import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { combineStorageFeeDays } from './storage-fee-rollup-combine';
import {
  calculateWarehouseStorageFees,
  storageFeeDecimal,
  type StorageFeeCalculation,
  type StorageFeeLotResult,
  type StorageFeeOpeningLotInput,
} from './storage-fee-calculator';

export type Checkpoint = {
  openings: StorageFeeOpeningLotInput[];
  warnings: StorageFeeCalculation['warnings'];
  lots: Record<string, StorageFeeLotResult>;
};

/** Carry lifetime lot fields while keeping fee and selected days specific to this day. */
export function advanceCheckpoint(
  previous: Checkpoint,
  calculation: StorageFeeCalculation,
): { checkpoint: Checkpoint; result: StorageFeeCalculation } {
  const liveLots = new Set(calculation.nextOpenings.map((lot) => lot.id));
  const lots: Record<string, StorageFeeLotResult> = {};
  const rows = calculation.rows.map((row) => {
    const prior = previous.lots[row.lotKey];
    const mergeList = (left: string, right: string, numeric = false) =>
      [
        ...new Set(
          [left, right].flatMap((value) => value.split(', ').filter(Boolean)),
        ),
      ]
        .sort(numeric ? (a, b) => Number(a) - Number(b) : undefined)
        .join(', ');
    const merged: StorageFeeLotResult = prior
      ? {
          ...row,
          receivedWeightKg: prior.receivedWeightKg,
          receivedQuantity: prior.receivedQuantity,
          exportedWeightKg: storageFeeDecimal.formatWeight(
            storageFeeDecimal.parseWeight(prior.exportedWeightKg) +
              storageFeeDecimal.parseWeight(row.exportedWeightKg),
          ),
          storedDays: prior.storedDays + row.storedDays,
          rateSummary: mergeList(prior.rateSummary, row.rateSummary),
          freeDaysSummary: mergeList(
            prior.freeDaysSummary,
            row.freeDaysSummary,
            true,
          ),
        }
      : row;
    if (liveLots.has(row.lotKey)) lots[row.lotKey] = merged;
    return merged;
  });
  return {
    checkpoint: {
      openings: calculation.nextOpenings,
      warnings: calculation.warnings,
      lots,
    },
    result: { ...calculation, rows },
  };
}

function nextDate(value: string): string {
  return nextDateOffset(value, 1);
}

function nextDateOffset(value: string, count: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** Builds closed calendar days sequentially from the previous FIFO checkpoint. */
@Injectable()
export class StorageFeeRollupService {
  constructor(private readonly dataSource: DataSource) {}

  async closeHubThrough(hubId: number, throughDate: string): Promise<number> {
    return (await this.process(hubId, throughDate)).processed;
  }

  async calculateReport(
    hubId: number,
    fromDate: string,
    toDate: string,
    today: string,
  ): Promise<StorageFeeCalculation> {
    return (
      await this.process(hubId, toDate, {
        fromDate,
        liveDate: toDate === today ? today : undefined,
      })
    ).calculation!;
  }

  private async process(
    hubId: number,
    throughDate: string,
    report?: { fromDate: string; liveDate?: string },
  ): Promise<{ processed: number; calculation?: StorageFeeCalculation }> {
    return this.dataSource.transaction(async (manager) => {
      // The dirty row is also locked by ledger/config triggers. A concurrent
      // writer waits until this snapshot commits, then marks it dirty again.
      const [activation] = await manager.query(
        `SELECT "id", "activationDate"::text AS "activationDate", "transactionWatermark"
         FROM "warehouse_storage_fee_activation" WHERE "hubId"=$1`,
        [hubId],
      );
      if (!activation || throughDate < activation.activationDate)
        return {
          processed: 0,
          calculation: report ? combineStorageFeeDays([]) : undefined,
        };
      await manager.query(
        `INSERT INTO "warehouse_storage_fee_rollup_dirty" ("hubId", "dirtyFrom")
         VALUES ($1, '9999-12-31') ON CONFLICT ("hubId") DO NOTHING`,
        [hubId],
      );
      const [dirty] = await manager.query(
        `SELECT "dirtyFrom"::text AS "dirtyFrom" FROM "warehouse_storage_fee_rollup_dirty" WHERE "hubId"=$1 FOR UPDATE`,
        [hubId],
      );
      if (dirty.dirtyFrom <= throughDate) {
        await manager.query(
          `DELETE FROM "warehouse_storage_fee_daily_rollup" WHERE "hubId"=$1 AND "reportDate">=$2::date`,
          [hubId, dirty.dirtyFrom],
        );
      }
      const [latest] = await manager.query(
        `SELECT "reportDate"::text AS "reportDate", "checkpoint", "transactionWatermark"
         FROM "warehouse_storage_fee_daily_rollup" WHERE "hubId"=$1 AND "reportDate" <= $2::date
         ORDER BY "reportDate" DESC LIMIT 1`,
        [
          hubId,
          report?.liveDate ? nextDateOffset(report.liveDate, -1) : throughDate,
        ],
      );
      let checkpoint: Checkpoint;
      let watermark = Number(
        latest?.transactionWatermark ?? activation.transactionWatermark,
      );
      let day = latest
        ? nextDate(latest.reportDate)
        : activation.activationDate;
      if (latest) {
        checkpoint = latest.checkpoint as Checkpoint;
      } else {
        const exceptions = await manager.query(
          `SELECT MIN("orderId")::int AS "orderId", "orderCode", MIN("message") AS "message"
           FROM "warehouse_storage_fee_opening_exception" WHERE "activationId"=$1 GROUP BY "orderCode" ORDER BY "orderCode"`,
          [activation.id],
        );
        const lots = await manager.query(
          `SELECT l."id", l."orderId", o."orderCode", o."goodsDescription", l."openingQuantity"::text AS "quantity",
                  l."openingWeightKg"::numeric(30,12)::text AS "weightKg", a."activationDate"::text AS "receivedDate",
                  to_char(a."activatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "receivedAt"
           FROM "warehouse_storage_fee_opening_lot" l JOIN "warehouse_storage_fee_activation" a ON a.id=l."activationId"
           JOIN "order" o ON o.id=l."orderId" WHERE l."activationId"=$1 ORDER BY l."orderId",l.id`,
          [activation.id],
        );
        checkpoint = {
          openings: lots.map((row: any) => ({
            ...row,
            id: `opening-${row.id}`,
            orderId: Number(row.orderId),
            invoiceCode: null,
            isOpening: true,
          })),
          warnings: exceptions,
          lots: {},
        };
      }
      const configs = await manager.query(
        `SELECT "fromDate"::text, "toDate"::text, "feePerTonDay"::text, "freeDays" FROM "warehouse_storage_fee_config_version" WHERE "hubId"=$1 ORDER BY "fromDate", id`,
        [hubId],
      );
      let processed = 0;
      let liveResult: StorageFeeCalculation | undefined;
      while (day <= throughDate) {
        const events = await manager.query(
          `SELECT tx.id, tx."orderId", o."orderCode", o."goodsDescription", tx.type,
                  tx.quantity::text AS quantity,
                  CASE WHEN tx.weight::text IN ('NaN','Infinity','-Infinity') OR ABS(tx.weight) >= 1e18
                       THEN 'NaN' ELSE tx.weight::numeric(30,12)::text END AS "weightKg",
                  to_char(((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'),'YYYY-MM-DD') AS "eventDate",
                  to_char(tx."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.US') AS "createdAt", tx."invoiceCode", tx."tripCode"
           FROM "order_inventory_transaction" tx JOIN "order" o ON o.id=tx."orderId"
           WHERE tx."hubId"=$1 AND tx.id>$2 AND tx."deletedAt" IS NULL
             AND tx.type IN ('INBOUND','OUTBOUND','TRANSFER','ADJUSTMENT')
             AND tx."createdAt" >= ($3::date::timestamp - interval '7 hours')
             AND tx."createdAt" < (($3::date + 1)::timestamp - interval '7 hours')
           ORDER BY tx."createdAt", tx.id`,
          [hubId, activation.transactionWatermark, day],
        );
        const result = calculateWarehouseStorageFees({
          activationDate: activation.activationDate,
          processingStartDate: day,
          fromDate: day,
          toDate: day,
          openings: checkpoint.openings,
          priorWarnings: checkpoint.warnings,
          events,
          configs,
        });
        watermark = events.reduce(
          (max: number, event: any) => Math.max(max, Number(event.id)),
          watermark,
        );
        const advanced = advanceCheckpoint(checkpoint, result);
        checkpoint = advanced.checkpoint;
        if (day === report?.liveDate) {
          liveResult = advanced.result;
        } else
          await manager.query(
            `INSERT INTO "warehouse_storage_fee_daily_rollup" ("hubId","reportDate","transactionWatermark","checkpoint","dayResult")
           VALUES ($1,$2::date,$3,$4::jsonb,$5::jsonb)
           ON CONFLICT ("hubId","reportDate") DO UPDATE SET "transactionWatermark"=EXCLUDED."transactionWatermark", "checkpoint"=EXCLUDED."checkpoint", "dayResult"=EXCLUDED."dayResult", "calculatedAt"=now()`,
            [
              hubId,
              day,
              watermark,
              JSON.stringify(checkpoint),
              JSON.stringify(advanced.result),
            ],
          );
        if (day !== report?.liveDate) processed++;
        day = nextDate(day);
      }
      // Preserve future invalidations; they matter when that day closes.
      if (dirty.dirtyFrom <= throughDate) {
        await manager.query(
          `UPDATE "warehouse_storage_fee_rollup_dirty" SET "dirtyFrom"='9999-12-31' WHERE "hubId"=$1`,
          [hubId],
        );
      }
      if (!report) return { processed };
      const stored = await manager.query(
        `SELECT "dayResult" FROM "warehouse_storage_fee_daily_rollup" WHERE "hubId"=$1 AND "reportDate">=$2::date AND "reportDate"<=$3::date ORDER BY "reportDate"`,
        [
          hubId,
          report.fromDate,
          report.liveDate ? nextDateOffset(report.liveDate, -1) : throughDate,
        ],
      );
      const days: StorageFeeCalculation[] = stored.map(
        (item: any) => item.dayResult,
      );
      if (liveResult && report.liveDate! >= report.fromDate)
        days.push(liveResult);
      return { processed, calculation: combineStorageFeeDays(days) };
    });
  }
}
