import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { HubEntity } from '../../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { UserEntity } from '../../users/infrastructure/persistence/relational/entities/user.entity';
import { RoleEnum } from '../../roles/roles.enum';
import { CreateWarehouseStorageFeeConfigDto } from '../dto/create-warehouse-storage-fee-config.dto';
import { WarehouseStorageFeeReportQueryDto } from '../dto/warehouse-storage-fee-report-query.dto';
import { WarehouseStorageFeeActivationEntity } from '../infrastructure/persistence/relational/entities/warehouse-storage-fee-activation.entity';
import { WarehouseStorageFeeConfigEntity } from '../infrastructure/persistence/relational/entities/warehouse-storage-fee-config.entity';
import {
  calculateWarehouseStorageFees,
  storageFeeDecimal,
  type StorageFeeEventInput,
  type StorageFeeOpeningLotInput,
} from './storage-fee-calculator';

const BUSINESS_TIME_ZONE = 'Asia/Ho_Chi_Minh';

type AuthenticatedUser = Pick<UserEntity, 'id' | 'hubId' | 'role'> & {
  role?: any;
};

function businessDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

@Injectable()
export class WarehouseStorageFeesService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(HubEntity)
    private readonly hubRepository: Repository<HubEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    @InjectRepository(WarehouseStorageFeeConfigEntity)
    private readonly configRepository: Repository<WarehouseStorageFeeConfigEntity>,
    @InjectRepository(WarehouseStorageFeeActivationEntity)
    private readonly activationRepository: Repository<WarehouseStorageFeeActivationEntity>,
  ) {}

  private async resolveHubScope(
    user: AuthenticatedUser,
    requestedHubId?: number,
  ): Promise<{ hubId: number; isSuperAdmin: boolean }> {
    const dbUser = await this.userRepository.findOne({
      where: { id: Number(user.id) },
      relations: ['role'],
    });
    if (!dbUser) throw new ForbiddenException('Tài khoản không còn hoạt động.');
    const roleId = Number(dbUser.role?.id ?? (dbUser.role as any));
    const isSuperAdmin = roleId === RoleEnum.SUPER_ADMIN;
    if (roleId === RoleEnum.WAREHOUSE_MANAGER) {
      if (!dbUser.hubId) {
        throw new ForbiddenException('Tài khoản thủ kho chưa được gán Hub.');
      }
      if (requestedHubId && Number(requestedHubId) !== dbUser.hubId) {
        throw new ForbiddenException(
          'Bạn chỉ được xem báo cáo của Hub được gán.',
        );
      }
      return { hubId: dbUser.hubId, isSuperAdmin: false };
    }
    if (isSuperAdmin) {
      if (!requestedHubId || requestedHubId < 1) {
        throw new BadRequestException('Vui lòng chọn Hub để xem báo cáo.');
      }
      return { hubId: Number(requestedHubId), isSuperAdmin: true };
    }
    throw new ForbiddenException('Bạn không có quyền xem báo cáo phí lưu kho.');
  }

  private async assertSuperAdmin(user: AuthenticatedUser): Promise<UserEntity> {
    const dbUser = await this.userRepository.findOne({
      where: { id: Number(user.id) },
      relations: ['role'],
    });
    if (
      !dbUser ||
      Number(dbUser.role?.id ?? (dbUser.role as any)) !== RoleEnum.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        'Chỉ Super Admin được quản lý cấu hình phí lưu kho.',
      );
    }
    return dbUser;
  }

  private async assertHubExists(hubId: number): Promise<HubEntity> {
    const hub = await this.hubRepository.findOne({ where: { id: hubId } });
    if (!hub) throw new NotFoundException('Không tìm thấy Hub đang hoạt động.');
    return hub;
  }

  async getConfiguration(user: AuthenticatedUser, requestedHubId: number) {
    await this.assertSuperAdmin(user);
    const hub = await this.assertHubExists(requestedHubId);
    const [versions, activation] = await Promise.all([
      this.configRepository.find({
        where: { hubId: requestedHubId },
        relations: ['changedBy'],
        order: { effectiveFrom: 'DESC', id: 'DESC' },
      }),
      this.activationRepository.findOne({ where: { hubId: requestedHubId } }),
    ]);
    return {
      hub: { id: hub.id, code: hub.code, name: hub.name },
      activated: Boolean(activation),
      activation: activation
        ? {
            activationDate: activation.activationDate,
            openingOrderCount: activation.openingOrderCount,
            openingQuantity: activation.openingQuantity,
            openingWeightKg: activation.openingWeightKg,
            activatedAt: activation.activatedAt,
            activatedByUserId: activation.activatedByUserId,
          }
        : null,
      versions: versions.map((version) => ({
        id: version.id,
        feePerTonDay: version.feePerTonDay,
        freeDays: version.freeDays,
        effectiveFrom: version.effectiveFrom,
        changedByUserId: version.changedByUserId,
        changedByName: version.changedBy
          ? [version.changedBy.firstName, version.changedBy.lastName]
              .filter(Boolean)
              .join(' ') || version.changedBy.email
          : null,
        source: version.source,
        createdAt: version.createdAt,
      })),
    };
  }

  async createConfigurationVersion(
    user: AuthenticatedUser,
    hubId: number,
    dto: CreateWarehouseStorageFeeConfigDto,
  ) {
    const actor = await this.assertSuperAdmin(user);
    await this.assertHubExists(hubId);
    const today = businessDate();
    if (!isValidCalendarDate(dto.effectiveFrom)) {
      throw new BadRequestException('Ngày hiệu lực không hợp lệ.');
    }
    if (dto.effectiveFrom < today) {
      throw new BadRequestException(
        'Không thể đặt ngày hiệu lực lùi về quá khứ.',
      );
    }
    if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(dto.feePerTonDay)) {
      throw new BadRequestException('Đơn giá không hợp lệ.');
    }
    const existing = await this.configRepository.findOne({
      where: { hubId, effectiveFrom: dto.effectiveFrom },
    });
    if (existing) {
      throw new ConflictException('Hub đã có phiên bản cấu hình vào ngày này.');
    }
    const entity = this.configRepository.create({
      hubId,
      feePerTonDay: dto.feePerTonDay,
      freeDays: dto.freeDays,
      effectiveFrom: dto.effectiveFrom,
      changedByUserId: actor.id,
      source: 'SUPER_ADMIN',
    });
    const saved = await this.configRepository.save(entity);
    return {
      id: saved.id,
      hubId,
      feePerTonDay: saved.feePerTonDay,
      freeDays: saved.freeDays,
      effectiveFrom: saved.effectiveFrom,
      changedByUserId: saved.changedByUserId,
      createdAt: saved.createdAt,
    };
  }

  async activateHub(user: AuthenticatedUser, hubId: number) {
    const actor = await this.assertSuperAdmin(user);
    await this.assertHubExists(hubId);
    const activationDate = businessDate();
    const result = await this.dataSource.transaction(async (manager) => {
      // Inventory confirmation paths (including mixed existing/new-order
      // receipts) lock existing orders before inserting a new order. Follow the
      // same order-lock-first protocol here to avoid a Hub/order lock cycle.
      await manager.query(
        `SELECT "id" FROM "order" WHERE "deletedAt" IS NULL ORDER BY "id" FOR UPDATE`,
      );

      // New-order inserts take this Hub lock in the migration trigger. Taking it
      // after order locks serializes the watermark boundary without deadlocking
      // confirmations that already hold existing orders. NO KEY UPDATE remains
      // compatible with inventory FK KEY SHARE checks.
      await manager.query(
        'SELECT "id" FROM "hub" WHERE "id" = $1 FOR NO KEY UPDATE',
        [hubId],
      );

      const prior = await manager.query(
        'SELECT "id" FROM "warehouse_storage_fee_activation" WHERE "hubId" = $1',
        [hubId],
      );
      if (prior.length) {
        throw new ConflictException(
          'Theo dõi phí lưu kho của Hub này đã được bật.',
        );
      }
      const activeConfig = await manager.query(
        `SELECT "id" FROM "warehouse_storage_fee_config_version"
         WHERE "hubId" = $1 AND "effectiveFrom" <= $2::date
         ORDER BY "effectiveFrom" DESC, "id" DESC LIMIT 1`,
        [hubId, activationDate],
      );
      if (!activeConfig.length) {
        throw new BadRequestException(
          'Hub chưa có đơn giá hiệu lực cho ngày bật.',
        );
      }

      const watermarkRows = await manager.query(
        `SELECT COALESCE(MAX("id"), 0)::int AS "watermark" FROM "order_inventory_transaction"`,
      );
      const transactionWatermark = Number(watermarkRows[0]?.watermark ?? 0);
      const balances = await manager.query(
        `SELECT tx."orderId", o."orderCode", o."goodsDescription",
                SUM(CASE WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."quantity"
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -tx."quantity"
                         ELSE 0 END)::bigint::text AS "stockQuantity",
                SUM(CASE WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."weight"::numeric
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -(tx."weight"::numeric)
                         ELSE 0::numeric END)::numeric(30,12)::text AS "stockWeightKg",
                BOOL_OR(o."deletedAt" IS NOT NULL) AS "orderDeleted"
         FROM "order_inventory_transaction" tx
         JOIN "order" o ON o."id" = tx."orderId"
         WHERE tx."hubId" = $1 AND tx."deletedAt" IS NULL
         GROUP BY tx."orderId", o."orderCode", o."goodsDescription"
         HAVING SUM(CASE WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."quantity"
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -tx."quantity"
                         ELSE 0 END) <> 0
             OR SUM(CASE WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."weight"::numeric
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -(tx."weight"::numeric)
                         ELSE 0::numeric END) <> 0`,
        [hubId],
      );
      const openingLots: Array<{
        orderId: number;
        quantity: string;
        weightKg: string;
      }> = [];
      for (const row of balances) {
        const quantity = BigInt(row.stockQuantity);
        const weightKg = String(row.stockWeightKg);
        const weight = Number(weightKg);
        if (row.orderDeleted) {
          throw new BadRequestException(
            `Đơn ${row.orderCode} đã xóa mềm nhưng vẫn còn giao dịch tồn tại Hub; cần đối soát trước khi bật phí.`,
          );
        }
        if (quantity < 0n || !Number.isFinite(weight) || weight < 0) {
          throw new BadRequestException(
            `Đơn ${row.orderCode} có tồn kho âm hoặc khối lượng không hợp lệ; không thể chốt tồn mở đầu.`,
          );
        }
        if (weight > 0) {
          openingLots.push({
            orderId: Number(row.orderId),
            quantity: quantity.toString(),
            weightKg,
          });
        } else if (quantity > 0n) {
          throw new BadRequestException(
            `Đơn ${row.orderCode} còn ${quantity} kiện nhưng thiếu khối lượng; không thể bật phí.`,
          );
        }
      }

      const openingQuantity = openingLots.reduce(
        (sum, lot) => sum + BigInt(lot.quantity),
        0n,
      );
      const openingWeightScaled = openingLots.reduce(
        (sum, lot) => sum + storageFeeDecimal.parseWeight(lot.weightKg),
        0n,
      );
      const openingWeightKg =
        storageFeeDecimal.formatWeight(openingWeightScaled);
      const inserted = await manager.query(
        `INSERT INTO "warehouse_storage_fee_activation"
           ("hubId", "activationDate", "transactionWatermark", "openingOrderCount", "openingQuantity", "openingWeightKg", "activatedByUserId")
         VALUES ($1, $2::date, $3, $4, $5::bigint, $6::numeric, $7)
         RETURNING "id", "activatedAt"`,
        [
          hubId,
          activationDate,
          transactionWatermark,
          openingLots.length,
          openingQuantity.toString(),
          openingWeightKg,
          actor.id,
        ],
      );
      const activationId = Number(inserted[0].id);
      for (let offset = 0; offset < openingLots.length; offset += 500) {
        const batch = openingLots.slice(offset, offset + 500);
        const parameters: unknown[] = [];
        const values = batch.map((lot) => {
          const start = parameters.length;
          parameters.push(
            activationId,
            hubId,
            lot.orderId,
            lot.quantity,
            lot.weightKg,
          );
          return `($${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}::bigint, $${start + 5}::numeric)`;
        });
        await manager.query(
          `INSERT INTO "warehouse_storage_fee_opening_lot"
             ("activationId", "hubId", "orderId", "openingQuantity", "openingWeightKg")
           VALUES ${values.join(', ')}`,
          parameters,
        );
      }
      return {
        id: activationId,
        activationDate,
        transactionWatermark,
        openingOrderCount: openingLots.length,
        openingQuantity: openingQuantity.toString(),
        openingWeightKg,
        activatedAt: inserted[0].activatedAt,
      };
    });
    return result;
  }

  async getReport(
    user: AuthenticatedUser,
    query: WarehouseStorageFeeReportQueryDto,
    exportAll = false,
  ) {
    const scope = await this.resolveHubScope(user, query.hubId);
    const hub = await this.assertHubExists(scope.hubId);
    const activation = await this.activationRepository.findOne({
      where: { hubId: scope.hubId },
    });
    if (!activation) {
      throw new ConflictException(
        'Hub chưa được bật theo dõi phí lưu kho. Vui lòng liên hệ Super Admin.',
      );
    }

    const today = businessDate();
    const fromDate = query.fromDate ?? activation.activationDate;
    const toDate = query.toDate ?? today;
    if (!isValidCalendarDate(fromDate) || !isValidCalendarDate(toDate)) {
      throw new BadRequestException('Khoảng ngày báo cáo không hợp lệ.');
    }
    if (fromDate > toDate) {
      throw new BadRequestException(
        'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.',
      );
    }
    if (toDate > today) {
      throw new BadRequestException('Ngày kết thúc không được ở tương lai.');
    }

    const search = query.search?.trim();
    const [openingRows, eventRows, configRows] = await Promise.all([
      this.dataSource.query(
        `SELECT l."id", l."orderId", o."orderCode", o."goodsDescription",
                l."openingQuantity"::text AS "quantity",
                l."openingWeightKg"::numeric(30,12)::text AS "weightKg",
                a."activationDate"::text AS "receivedDate",
                to_char(a."activatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "receivedAt"
         FROM "warehouse_storage_fee_opening_lot" l
         JOIN "warehouse_storage_fee_activation" a ON a."id" = l."activationId"
         JOIN "order" o ON o."id" = l."orderId"
         WHERE l."activationId" = $1
           AND ($2::text IS NULL OR o."orderCode" ILIKE '%' || $2 || '%')
         ORDER BY l."orderId", l."id"`,
        [activation.id, search ?? null],
      ),
      this.dataSource.query(
        `SELECT tx."id", tx."orderId", o."orderCode", o."goodsDescription",
                tx."type", tx."quantity"::text AS "quantity",
                tx."weight"::numeric(30,12)::text AS "weightKg",
                to_char(((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'), 'YYYY-MM-DD') AS "eventDate",
                to_char(tx."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "createdAt",
                tx."invoiceCode", tx."tripCode"
         FROM "order_inventory_transaction" tx
         JOIN "order" o ON o."id" = tx."orderId"
         WHERE tx."hubId" = $1
           AND tx."id" > $2
           AND tx."deletedAt" IS NULL
           AND tx."type" IN ('INBOUND', 'OUTBOUND', 'TRANSFER', 'ADJUSTMENT')
           AND ((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= $3::date
           AND ((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date <= $4::date
           AND ($5::text IS NULL OR o."orderCode" ILIKE '%' || $5 || '%')
         ORDER BY tx."orderId", tx."createdAt" ASC, tx."id" ASC`,
        [
          scope.hubId,
          activation.transactionWatermark,
          activation.activationDate,
          toDate,
          search ?? null,
        ],
      ),
      this.configRepository.find({
        where: { hubId: scope.hubId },
        order: { effectiveFrom: 'ASC', id: 'ASC' },
      }),
    ]);

    const openings: StorageFeeOpeningLotInput[] = openingRows.map(
      (row: any) => ({
        id: `opening-${row.id}`,
        orderId: Number(row.orderId),
        orderCode: String(row.orderCode),
        goodsDescription: row.goodsDescription ?? null,
        quantity: String(row.quantity),
        weightKg: String(row.weightKg),
        receivedDate: String(row.receivedDate),
        receivedAt: String(row.receivedAt),
        invoiceCode: null,
        isOpening: true,
      }),
    );
    const events: StorageFeeEventInput[] = eventRows.map((row: any) => ({
      id: Number(row.id),
      orderId: Number(row.orderId),
      orderCode: String(row.orderCode),
      goodsDescription: row.goodsDescription ?? null,
      type: row.type,
      quantity: String(row.quantity),
      weightKg: String(row.weightKg),
      eventDate: String(row.eventDate),
      createdAt: String(row.createdAt),
      invoiceCode: row.invoiceCode ?? null,
      tripCode: row.tripCode ?? null,
    }));
    const calculation = calculateWarehouseStorageFees({
      activationDate: activation.activationDate,
      fromDate,
      toDate,
      openings,
      events,
      configs: configRows.map((config) => ({
        effectiveFrom: config.effectiveFrom,
        feePerTonDay: config.feePerTonDay,
        freeDays: config.freeDays,
      })),
    });

    const totalFeeVnd = calculation.rows.reduce(
      (sum, row) => sum + row.feeVnd,
      0,
    );
    const currentStockScaled = calculation.rows.reduce(
      (sum, row) => sum + storageFeeDecimal.parseWeight(row.remainingWeightKg),
      0n,
    );
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
    const rows = exportAll
      ? calculation.rows
      : calculation.rows.slice((page - 1) * limit, page * limit);
    return {
      hub: { id: hub.id, code: hub.code, name: hub.name },
      period: { fromDate, toDate },
      summary: {
        totalFeeVnd,
        currentStockKg: storageFeeDecimal.formatWeight(currentStockScaled),
        lotCount: calculation.rows.length,
        warningCount: calculation.warnings.length,
      },
      rows,
      dailyCharges: calculation.dailyCharges,
      outboundAllocations: calculation.outboundAllocations.filter(
        (allocation) =>
          allocation.outboundDate >= fromDate &&
          allocation.outboundDate <= toDate,
      ),
      warnings: calculation.warnings,
      pagination: exportAll
        ? null
        : {
            page,
            limit,
            total: calculation.rows.length,
            pageCount: Math.ceil(calculation.rows.length / limit),
          },
      calculatedAt: new Date().toISOString(),
      dataMode: 'LIVE_LEDGER_WITH_ACTIVATION_OPENING',
    };
  }
}
