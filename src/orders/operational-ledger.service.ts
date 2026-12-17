import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { HubEntity } from '../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { InventoryTransactionType } from './infrastructure/persistence/relational/entities/order-inventory-transaction.entity';
import {
  TripStopStatus,
  TripStopType,
} from '../trips/infrastructure/persistence/relational/entities/trip-stop.entity';
import { OrderCodeService } from './order-code.service';

/** Statuses meaning "order still a draft at its creating hub". */
export const DRAFT_LIKE_STATUSES = ['DRAFT', 'PENDING', 'WAITING'];

/** Context-aware warehouse status for the operator's "Đơn nháp" tab. */
export const WAREHOUSE_DRAFT_STATUSES = ['DRAFT'];

/**
 * Master Contract fields — immutable once the order leaves DRAFT.
 * Only SUPER_ADMIN may change them via PATCH /orders/:id/admin-override (with audit reason).
 */
export const CONTRACT_FIELDS = [
  'orderCode',
  'totalQuantity',
  'totalWeight',
  'totalVolume',
  'goodsDescription',
  'originHub',
  'originHubId',
  'destinationHub',
  'destinationHubId',
  'route',
] as const;

const INVOICE_PREFIX: Record<string, string> = {
  [InventoryTransactionType.INBOUND]: 'PNK', // Phiếu nhập kho
  [InventoryTransactionType.TRANSFER]: 'PXK', // Phiếu xuất luân chuyển
  [InventoryTransactionType.OUTBOUND]: 'PGH', // Phiếu giao hàng khách
  [InventoryTransactionType.ADJUSTMENT]: 'DCH', // Phiếu điều chỉnh hợp đồng
};

export interface UpsertTripStopInput {
  tripCode: string;
  hubId: number;
  status: TripStopStatus;
  stopType?: TripStopType;
  stopSequence?: number;
  userId?: number | null;
}

/**
 * Operational ledger helpers shared by Warehouse, Orders and Trips services:
 *  - SD trip code allocation (global Postgres sequence)
 *  - Invoice code allocation (atomic counter per hub / type / month)
 *  - Trip stop upsert (per-hub trip status, never downgrades COMPLETED)
 *  - Per-hub stock computed from the invoice ledger
 *  - SQL fragments resolving an order's status from the viewer hub's perspective
 */
@Injectable()
export class OperationalLedgerService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly orderCodeService: OrderCodeService,
  ) {}

  private em(manager?: EntityManager): EntityManager {
    return manager || this.dataSource.manager;
  }

  /** Allocate the next global short trip code: SD1, SD2, ... SD101 ... */
  async generateTripCode(manager?: EntityManager): Promise<string> {
    const rows = await this.em(manager).query(
      `SELECT nextval('trip_code_sd_seq') AS "seq"`,
    );
    return `SD${Number(rows?.[0]?.seq)}`;
  }

  /** Short hub code used inside invoice codes (e.g. HCM, HYN). */
  private resolveHubCode(hub: HubEntity | null): string {
    if (!hub) return 'HQ';
    if (hub.orderCodePrefix) return hub.orderCodePrefix;
    return (
      hub.code?.replace(/^HUB-/, '').replace(/-01$/, '').replace(/-/g, '_') ||
      'HUB'
    );
  }

  /**
   * Allocate an invoice code atomically: {PNK|PXK|PGH|DCH}-{HUB}-{YYMM}-{SEQ}.
   * Reuses `order_code_counter` with a reserved key (`INV-XXX`) that cannot collide with
   * operator initials (initials never contain '-').
   */
  async generateInvoiceCode(
    type: InventoryTransactionType | string,
    hubId: number | null | undefined,
    manager?: EntityManager,
  ): Promise<string> {
    const em = this.em(manager);
    const prefix = INVOICE_PREFIX[type] || 'PGD';
    const hub = hubId
      ? await em.findOne(HubEntity, { where: { id: hubId } })
      : null;
    const hubCode = this.resolveHubCode(hub);
    const yearMonth = this.orderCodeService.getYearMonthPeriod();

    const result = await em.query(
      `INSERT INTO "order_code_counter" ("hubId", "operatorInitials", "yearMonth", "lastSequence", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, 1, NOW(), NOW())
       ON CONFLICT ("hubId", "operatorInitials", "yearMonth")
       DO UPDATE SET "lastSequence" = "order_code_counter"."lastSequence" + 1, "updatedAt" = NOW()
       RETURNING "lastSequence"`,
      [hub?.id ?? 0, `INV-${prefix}`, yearMonth],
    );
    const seq = Number(result?.[0]?.lastSequence) || 1;
    const seqStr = seq < 1000 ? String(seq).padStart(3, '0') : String(seq);
    return `${prefix}-${hubCode}-${yearMonth}-${seqStr}`;
  }

  /**
   * Create or update the stop of a logical trip at a hub.
   * A COMPLETED stop is never downgraded back to PENDING.
   */
  async upsertTripStop(
    input: UpsertTripStopInput,
    manager?: EntityManager,
  ): Promise<void> {
    const isCompleted = input.status === TripStopStatus.COMPLETED;
    await this.em(manager).query(
      `INSERT INTO "trip_stop" ("tripCode", "hubId", "stopSequence", "stopType", "status", "processedAt", "processedByUserId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::boolean THEN NOW() ELSE NULL END, $7, NOW(), NOW())
       ON CONFLICT ("tripCode", "hubId") DO UPDATE SET
         "status" = CASE WHEN "trip_stop"."status" = 'COMPLETED' THEN 'COMPLETED' ELSE EXCLUDED."status" END,
         "processedAt" = COALESCE("trip_stop"."processedAt", EXCLUDED."processedAt"),
         "processedByUserId" = COALESCE("trip_stop"."processedByUserId", EXCLUDED."processedByUserId"),
         "deletedAt" = NULL,
         "updatedAt" = NOW()`,
      [
        input.tripCode,
        input.hubId,
        input.stopSequence ?? 1,
        input.stopType ?? TripStopType.TRANSIT,
        input.status,
        isCompleted,
        isCompleted ? (input.userId ?? null) : null,
      ],
    );
  }

  /**
   * Stock of an order at a hub from the invoice ledger:
   * SUM(INBOUND + signed ADJUSTMENT) - SUM(OUTBOUND + TRANSFER).
   * Returns null when the hub has no ledger rows.
   */
  async getHubStock(
    orderId: number,
    hubId: number,
    manager?: EntityManager,
  ): Promise<number | null> {
    const rows = await this.em(manager).query(
      `SELECT COUNT(*)::int AS "cnt",
              COALESCE(SUM(CASE WHEN "type" = 'INBOUND' THEN "quantity"
                                WHEN "type" = 'ADJUSTMENT' THEN "quantity"
                                WHEN "type" IN ('OUTBOUND', 'TRANSFER') THEN -"quantity"
                                ELSE 0 END), 0)::int AS "stock"
       FROM "order_inventory_transaction"
       WHERE "orderId" = $1 AND "hubId" = $2 AND "deletedAt" IS NULL`,
      [orderId, hubId],
    );
    if (!rows?.[0] || Number(rows[0].cnt) === 0) return null;
    return Number(rows[0].stock);
  }

  /**
   * Quantity of an order still on a logical trip (loaded by TRANSFER invoices minus
   * quantities already received by INBOUND invoices referencing the same trip).
   */
  async getInTransitQuantity(
    orderId: number,
    tripCode: string,
    manager?: EntityManager,
  ): Promise<{ loaded: number; received: number; inTransit: number }> {
    const rows = await this.em(manager).query(
      `SELECT
         COALESCE(SUM(CASE WHEN "type" = 'TRANSFER' THEN "quantity" ELSE 0 END), 0)::int AS "loaded",
         COALESCE(SUM(CASE WHEN "type" = 'INBOUND' THEN "quantity" ELSE 0 END), 0)::int AS "received"
       FROM "order_inventory_transaction"
       WHERE "orderId" = $1 AND "tripCode" = $2 AND "deletedAt" IS NULL`,
      [orderId, tripCode],
    );
    const loaded = Number(rows?.[0]?.loaded) || 0;
    const received = Number(rows?.[0]?.received) || 0;
    return { loaded, received, inTransit: Math.max(0, loaded - received) };
  }

  /**
   * Ledger inbound vs exported weight & volume for an order at a hub.
   */
  async getHubWeightVolumeLedger(
    orderId: number,
    hubId: number | null | undefined,
    manager?: EntityManager,
  ): Promise<{
    inboundWeight: number;
    inboundVolume: number;
    exportedWeight: number;
    exportedVolume: number;
  }> {
    const em = this.em(manager);
    const rows = await em.query(
      `SELECT
         COALESCE(SUM(CASE WHEN "type" = 'INBOUND' THEN COALESCE("weight", 0)
                           WHEN "type" = 'ADJUSTMENT' THEN COALESCE("weight", 0) ELSE 0 END), 0)::float AS "inboundWeight",
         COALESCE(SUM(CASE WHEN "type" = 'INBOUND' THEN COALESCE("volume", 0)
                           WHEN "type" = 'ADJUSTMENT' THEN COALESCE("volume", 0) ELSE 0 END), 0)::float AS "inboundVolume",
         COALESCE(SUM(CASE WHEN "type" IN ('OUTBOUND', 'TRANSFER') THEN COALESCE("weight", 0) ELSE 0 END), 0)::float AS "exportedWeight",
         COALESCE(SUM(CASE WHEN "type" IN ('OUTBOUND', 'TRANSFER') THEN COALESCE("volume", 0) ELSE 0 END), 0)::float AS "exportedVolume"
       FROM "order_inventory_transaction"
       WHERE "orderId" = $1
         AND "deletedAt" IS NULL
         ${hubId ? 'AND ("hubId" = $2 OR "hubId" IS NULL)' : ''}`,
      hubId ? [orderId, hubId] : [orderId],
    );
    const round3 = (n: number) => Math.round(n * 1000) / 1000;
    return {
      inboundWeight: round3(Number(rows?.[0]?.inboundWeight) || 0),
      inboundVolume: round3(Number(rows?.[0]?.inboundVolume) || 0),
      exportedWeight: round3(Number(rows?.[0]?.exportedWeight) || 0),
      exportedVolume: round3(Number(rows?.[0]?.exportedVolume) || 0),
    };
  }

  /**
   * Total packages of an order allocated to PENDING outbound/transfer trips from a hub,
   * optionally excluding a specific draft trip code (e.g. when resuming/updating that draft).
   */
  async getPendingOutboundAllocation(
    orderId: number,
    hubId: number | null | undefined,
    excludeTripCode?: string,
    manager?: EntityManager,
  ): Promise<{
    pendingQty: number;
    pendingWeight: number;
    pendingVolume: number;
    tripCodes: string[];
  }> {
    if (!hubId)
      return {
        pendingQty: 0,
        pendingWeight: 0,
        pendingVolume: 0,
        tripCodes: [],
      };
    const em = this.em(manager);
    const rows = await em.query(
      `SELECT COALESCE(SUM(COALESCE("quantityAllocated", 0)), 0)::int AS "pendingQty",
              COALESCE(SUM(COALESCE("weightAllocated", 0)), 0)::float AS "pendingWeight",
              COALESCE(SUM(COALESCE("volumeAllocated", 0)), 0)::float AS "pendingVolume",
              array_agg(DISTINCT "tripCode") FILTER (WHERE "tripCode" IS NOT NULL AND COALESCE("quantityAllocated", 0) > 0) AS "tripCodes"
       FROM "trip"
       WHERE "orderId" = $1
         AND "originHubId" = $2
         AND "status" = 'PENDING'
         AND "type" IN ('OUTBOUND', 'TRANSFER')
         AND "type" != 'INBOUND'
         AND "deletedAt" IS NULL
         AND ($3::text IS NULL OR "tripCode" != $3)`,
      [orderId, hubId, excludeTripCode || null],
    );
    const pendingQty = Number(rows?.[0]?.pendingQty) || 0;
    const pendingWeight =
      Math.round((Number(rows?.[0]?.pendingWeight) || 0) * 1000) / 1000;
    const pendingVolume =
      Math.round((Number(rows?.[0]?.pendingVolume) || 0) * 1000) / 1000;
    const tripCodes: string[] = rows?.[0]?.tripCodes || [];
    return { pendingQty, pendingWeight, pendingVolume, tripCodes };
  }

  /**
   * Batch calculation of pending inbound allocations (draft/pending inbound trips not yet
   * recorded in the inbound inventory ledger) for multiple orders at a hub.
   */
  async getBatchPendingInboundAllocations(
    orderIds: number[],
    hubId?: number | null,
    manager?: EntityManager,
  ): Promise<
    Map<
      number,
      {
        pendingQty: number;
        pendingWeight: number;
        pendingVolume: number;
        tripCodes: string[];
      }
    >
  > {
    const map = new Map<
      number,
      {
        pendingQty: number;
        pendingWeight: number;
        pendingVolume: number;
        tripCodes: string[];
      }
    >();
    if (orderIds.length === 0) return map;
    const em = this.em(manager);
    const rows = await em.query(
      `SELECT t."orderId",
              COALESCE(SUM(COALESCE(t."quantityAllocated", 0)), 0)::int AS "pendingQty",
              COALESCE(SUM(COALESCE(t."weightAllocated", 0)), 0)::float AS "pendingWeight",
              COALESCE(SUM(COALESCE(t."volumeAllocated", 0)), 0)::float AS "pendingVolume",
              array_agg(DISTINCT t."tripCode") FILTER (WHERE t."tripCode" IS NOT NULL AND COALESCE(t."quantityAllocated", 0) > 0) AS "tripCodes"
       FROM "trip" t
       WHERE t."orderId" = ANY($1)
         AND t."status" IN ('PENDING', 'WAITING')
         AND t."type" = 'INBOUND'
         AND t."deletedAt" IS NULL
         ${hubId ? 'AND (t."originHubId" = $2 OR t."originHubId" IS NULL)' : ''}
         AND NOT EXISTS (
           SELECT 1 FROM "order_inventory_transaction" oit
           WHERE oit."orderId" = t."orderId"
             AND (oit."tripId" = t."id" OR (t."tripCode" IS NOT NULL AND oit."tripCode" = t."tripCode"))
             AND oit."type" = 'INBOUND'
             AND oit."deletedAt" IS NULL
         )
       GROUP BY t."orderId"`,
      hubId ? [orderIds, hubId] : [orderIds],
    );
    for (const r of rows) {
      map.set(Number(r.orderId), {
        pendingQty: Number(r.pendingQty) || 0,
        pendingWeight: Math.round((Number(r.pendingWeight) || 0) * 1000) / 1000,
        pendingVolume: Math.round((Number(r.pendingVolume) || 0) * 1000) / 1000,
        tripCodes: r.tripCodes || [],
      });
    }
    return map;
  }

  async getBatchPendingOutboundAllocations(
    orderIds: number[],
    hubId: number | null | undefined,
    excludeTripCode?: string,
    manager?: EntityManager,
  ): Promise<
    Map<
      number,
      {
        pendingQty: number;
        pendingWeight: number;
        pendingVolume: number;
        tripCodes: string[];
      }
    >
  > {
    const map = new Map<
      number,
      {
        pendingQty: number;
        pendingWeight: number;
        pendingVolume: number;
        tripCodes: string[];
      }
    >();
    if (!hubId || orderIds.length === 0) return map;
    const em = this.em(manager);
    const rows = await em.query(
      `SELECT "orderId",
              COALESCE(SUM(COALESCE("quantityAllocated", 0)), 0)::int AS "pendingQty",
              COALESCE(SUM(COALESCE("weightAllocated", 0)), 0)::float AS "pendingWeight",
              COALESCE(SUM(COALESCE("volumeAllocated", 0)), 0)::float AS "pendingVolume",
              array_agg(DISTINCT "tripCode") FILTER (WHERE "tripCode" IS NOT NULL AND COALESCE("quantityAllocated", 0) > 0) AS "tripCodes"
       FROM "trip"
       WHERE "orderId" = ANY($1)
         AND "originHubId" = $2
         AND "status" = 'PENDING'
         AND "type" IN ('OUTBOUND', 'TRANSFER')
         AND "type" != 'INBOUND'
         AND "deletedAt" IS NULL
         AND ($3::text IS NULL OR "tripCode" != $3)
       GROUP BY "orderId"`,
      [orderIds, hubId, excludeTripCode || null],
    );
    for (const r of rows) {
      map.set(Number(r.orderId), {
        pendingQty: Number(r.pendingQty) || 0,
        pendingWeight: Math.round((Number(r.pendingWeight) || 0) * 1000) / 1000,
        pendingVolume: Math.round((Number(r.pendingVolume) || 0) * 1000) / 1000,
        tripCodes: r.tripCodes || [],
      });
    }
    return map;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // SQL fragments (TypeORM query builder, main alias `order`, param `:userHubId`)
  // ───────────────────────────────────────────────────────────────────────────

  /** Ledger stock of `order` at the viewer hub, including signed adjustments. */
  hubStockSql(): string {
    return `COALESCE((SELECT SUM(CASE WHEN hstx."type" = 'INBOUND' THEN hstx."quantity" WHEN hstx."type" = 'ADJUSTMENT' THEN hstx."quantity" WHEN hstx."type" IN ('OUTBOUND', 'TRANSFER') THEN -hstx."quantity" ELSE 0 END) FROM "order_inventory_transaction" hstx WHERE hstx."orderId" = order.id AND hstx."hubId" = :userHubId AND hstx."deletedAt" IS NULL), 0)`;
  }

  /** Signed inventory weight currently held at the viewer hub. */
  hubWeightSql(): string {
    return `COALESCE((SELECT SUM(CASE WHEN hwt."type" = 'ADJUSTMENT' THEN COALESCE(hwt."weight", 0) WHEN hwt."type" = 'INBOUND' THEN COALESCE(hwt."weight", CASE WHEN COALESCE("order"."totalQuantity", 0) > 0 THEN "order"."totalWeight"::float * hwt."quantity"::float / "order"."totalQuantity"::float ELSE 0 END) WHEN hwt."type" IN ('OUTBOUND', 'TRANSFER') THEN -COALESCE(hwt."weight", CASE WHEN COALESCE("order"."totalQuantity", 0) > 0 THEN "order"."totalWeight"::float * hwt."quantity"::float / "order"."totalQuantity"::float ELSE 0 END) ELSE 0 END) FROM "order_inventory_transaction" hwt WHERE hwt."orderId" = order.id AND hwt."hubId" = :userHubId AND hwt."deletedAt" IS NULL), 0)`;
  }

  /** Signed inventory volume currently held at the viewer hub. */
  hubVolumeSql(): string {
    return `COALESCE((SELECT SUM(CASE WHEN hvt."type" = 'ADJUSTMENT' THEN COALESCE(hvt."volume", 0) WHEN hvt."type" = 'INBOUND' THEN COALESCE(hvt."volume", CASE WHEN COALESCE("order"."totalQuantity", 0) > 0 THEN "order"."totalVolume"::float * hvt."quantity"::float / "order"."totalQuantity"::float ELSE 0 END) WHEN hvt."type" IN ('OUTBOUND', 'TRANSFER') THEN -COALESCE(hvt."volume", CASE WHEN COALESCE("order"."totalQuantity", 0) > 0 THEN "order"."totalVolume"::float * hvt."quantity"::float / "order"."totalQuantity"::float ELSE 0 END) ELSE 0 END) FROM "order_inventory_transaction" hvt WHERE hvt."orderId" = order.id AND hvt."hubId" = :userHubId AND hvt."deletedAt" IS NULL), 0)`;
  }

  /**
   * Goods of `order` are on a trip whose stop at the viewer hub is still PENDING and the
   * order is meant to be unloaded there (its final hub is the viewer hub, has no hub, or
   * the trip does not stop at its final hub).
   */
  pendingInboundSql(): string {
    return `EXISTS (SELECT 1 FROM "trip_stop" pits WHERE pits."tripCode" = order.currentTripCode AND pits."hubId" = :userHubId AND pits."status" = 'PENDING' AND pits."deletedAt" IS NULL AND (order.destinationHubId = :userHubId OR order.destinationHubId IS NULL OR NOT EXISTS (SELECT 1 FROM "trip_stop" pits2 WHERE pits2."tripCode" = pits."tripCode" AND pits2."hubId" = order.destinationHubId AND pits2."deletedAt" IS NULL)))`;
  }

  /** A transfer is not a warehouse inbound order while its receiving stop is pending. */
  pendingTransferInboundAtHubSql(): string {
    return `EXISTS (SELECT 1 FROM "trip_stop" ptis JOIN "trip" ptit ON ptit."tripCode" = ptis."tripCode" AND ptit."deletedAt" IS NULL WHERE ptis."tripCode" = order.currentTripCode AND ptis."hubId" = :userHubId AND ptis."status" = 'PENDING' AND ptis."deletedAt" IS NULL AND ptit."type" = 'TRANSFER')`;
  }

  /** A warehouse user-created inbound draft belongs to the hub on its pending trip row. */
  pendingInboundDraftAtHubSql(): string {
    return `EXISTS (SELECT 1 FROM "trip" pibt WHERE pibt."orderId" = order.id AND pibt."originHubId" = :userHubId AND pibt."type" = 'INBOUND' AND pibt."status" IN ('PENDING', 'WAITING') AND pibt."assignedByUserId" IS NOT NULL AND pibt."deletedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "order_inventory_transaction" pibtx WHERE pibtx."orderId" = pibt."orderId" AND (pibtx."tripId" = pibt."id" OR (pibt."tripCode" IS NOT NULL AND pibtx."tripCode" = pibt."tripCode")) AND pibtx."type" = 'INBOUND' AND pibtx."deletedAt" IS NULL))`;
  }

  /** The viewer hub already issued an outbound/transfer invoice for `order`. */
  hubDispatchedSql(): string {
    return `EXISTS (SELECT 1 FROM "order_inventory_transaction" hdtx WHERE hdtx."orderId" = order.id AND hdtx."hubId" = :userHubId AND hdtx."type" IN ('OUTBOUND', 'TRANSFER') AND hdtx."deletedAt" IS NULL)`;
  }

  /**
   * Context-aware (hub-scoped) order status:
   *  - DRAFT              : still a draft at this hub
   *  - INBOUND (Lưu kho)  : this hub holds stock
   *  - PENDING_INBOUND    : on a trip heading to this hub, not yet received (Chờ nhập kho)
   *  - COMPLETED_INBOUND  : this hub dispatched everything it held (Đã xuất kho)
   *  - otherwise          : the global order status
   */
  hubStatusSql(): string {
    const draftList = DRAFT_LIKE_STATUSES.map((s) => `'${s}'`).join(', ');
    return `(CASE
      WHEN ${this.hubStockSql()} > 0 THEN 'INBOUND'
      WHEN ${this.pendingInboundDraftAtHubSql()} THEN 'DRAFT'
      WHEN ${this.pendingInboundSql()} THEN 'PENDING_INBOUND'
      WHEN order.status IN (${draftList}) AND COALESCE(order.currentHubId, order.originHubId) = :userHubId THEN 'DRAFT'
      WHEN ${this.hubDispatchedSql()} AND ${this.hubStockSql()} <= 0 THEN 'COMPLETED_INBOUND'
      WHEN (order.remainingQuantity = 0 OR order.outboundQuantity >= order.totalQuantity) THEN 'COMPLETED_INBOUND'
      WHEN order.status IN ('INBOUND', 'STORED', 'LUU_KHO', 'IN_WAREHOUSE') AND ${this.hubStockSql()} <= 0 THEN 'COMPLETED_INBOUND'
      ELSE order.status END)`;
  }

  /** Visibility scope of a WAREHOUSE_MANAGER over orders. */
  hubScopeSql(): string {
    return `(order.originHubId = :userHubId OR order.destinationHubId = :userHubId OR order.currentHubId = :userHubId OR EXISTS (SELECT 1 FROM "order_inventory_transaction" sctx WHERE sctx."orderId" = order.id AND sctx."hubId" = :userHubId AND sctx."deletedAt" IS NULL) OR EXISTS (SELECT 1 FROM "trip_stop" scts WHERE scts."tripCode" = order.currentTripCode AND scts."hubId" = :userHubId AND scts."deletedAt" IS NULL) OR ${this.pendingInboundDraftAtHubSql()})`;
  }
}
