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
import { storageFeeDecimal } from './storage-fee-calculator';
import { StorageFeeRollupService } from './storage-fee-rollup.service';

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
    private readonly rollup: StorageFeeRollupService,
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
        order: { fromDate: 'DESC', id: 'DESC' },
      }),
      this.activationRepository.findOne({ where: { hubId: requestedHubId } }),
    ]);
    const exceptions = activation
      ? await this.dataSource.query(
          `SELECT MIN("orderId")::int AS "orderId", "orderCode", MIN("message") AS "message"
           FROM "warehouse_storage_fee_opening_exception" WHERE "activationId"=$1 GROUP BY "orderCode" ORDER BY "orderCode"`,
          [activation.id],
        )
      : [];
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
            exceptionCount: exceptions.length,
            exceptions,
          }
        : null,
      versions: versions.map((version) => ({
        id: version.id,
        feePerTonDay: version.feePerTonDay,
        freeDays: version.freeDays,
        fromDate: version.fromDate,
        toDate: version.toDate,
        effectiveFrom: version.fromDate,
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
    const fromDate = dto.fromDate ?? dto.effectiveFrom;
    if (!fromDate || !isValidCalendarDate(fromDate)) {
      throw new BadRequestException('Ngày bắt đầu không hợp lệ.');
    }
    const toDate = dto.toDate || null;
    if (toDate && !isValidCalendarDate(toDate)) {
      throw new BadRequestException('Ngày kết thúc không hợp lệ.');
    }
    if (toDate && toDate < fromDate) {
      throw new BadRequestException(
        'Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.',
      );
    }
    if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(dto.feePerTonDay)) {
      throw new BadRequestException('Đơn giá không hợp lệ.');
    }
    const saved = await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `warehouse-storage-fee-config:${hubId}`,
      ]);
      const overlaps = await manager.query(
        `SELECT "id" FROM "warehouse_storage_fee_config_version"
         WHERE "hubId"=$1
           AND "fromDate" <= COALESCE($3::date, 'infinity'::date)
           AND ("toDate" IS NULL OR "toDate" >= $2::date)
         LIMIT 1`,
        [hubId, fromDate, toDate],
      );
      if (overlaps.length) {
        throw new ConflictException(
          'Khoảng ngày bị trùng với một cấu hình khác của Hub.',
        );
      }
      const entity = manager
        .getRepository(WarehouseStorageFeeConfigEntity)
        .create({
          hubId,
          feePerTonDay: dto.feePerTonDay,
          freeDays: dto.freeDays,
          fromDate,
          toDate,
          changedByUserId: actor.id,
          source: 'SUPER_ADMIN',
        });
      return manager
        .getRepository(WarehouseStorageFeeConfigEntity)
        .save(entity);
    });
    return {
      id: saved.id,
      hubId,
      feePerTonDay: saved.feePerTonDay,
      freeDays: saved.freeDays,
      fromDate: saved.fromDate,
      toDate: saved.toDate,
      effectiveFrom: saved.fromDate,
      changedByUserId: saved.changedByUserId,
      createdAt: saved.createdAt,
    };
  }

  async updateConfigurationInterval(
    user: AuthenticatedUser,
    hubId: number,
    configId: number,
    requestedToDate: string | null,
  ) {
    const actor = await this.assertSuperAdmin(user);
    await this.assertHubExists(hubId);
    const toDate = requestedToDate || null;
    if (toDate && !isValidCalendarDate(toDate)) {
      throw new BadRequestException('Ngày kết thúc không hợp lệ.');
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `warehouse-storage-fee-config:${hubId}`,
      ]);
      const [current] = await manager.query(
        `SELECT "id", "fromDate"::text AS "fromDate", "toDate"::text AS "toDate"
         FROM "warehouse_storage_fee_config_version"
         WHERE "id"=$1 AND "hubId"=$2 FOR UPDATE`,
        [configId, hubId],
      );
      if (!current) throw new NotFoundException('Không tìm thấy cấu hình phí.');
      if (toDate && toDate < current.fromDate) {
        throw new BadRequestException(
          'Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.',
        );
      }
      const overlaps = await manager.query(
        `SELECT "id" FROM "warehouse_storage_fee_config_version"
         WHERE "hubId"=$1 AND "id"<>$2
           AND "fromDate" <= COALESCE($4::date, 'infinity'::date)
           AND ("toDate" IS NULL OR "toDate" >= $3::date)
         LIMIT 1`,
        [hubId, configId, current.fromDate, toDate],
      );
      if (overlaps.length) {
        throw new ConflictException(
          'Khoảng ngày bị trùng với một cấu hình khác của Hub.',
        );
      }
      await manager.query(
        `UPDATE "warehouse_storage_fee_config_version"
         SET "toDate"=$3::date, "changedByUserId"=$4
         WHERE "id"=$1 AND "hubId"=$2`,
        [configId, hubId, toDate, actor.id],
      );
      return {
        id: configId,
        hubId,
        fromDate: current.fromDate,
        toDate,
      };
    });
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
         WHERE "hubId" = $1 AND "fromDate" <= $2::date
           AND ("toDate" IS NULL OR "toDate" >= $2::date)
         ORDER BY "fromDate" DESC, "id" DESC LIMIT 1`,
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
        `WITH balances AS (SELECT tx."orderId", o."orderCode", o."goodsDescription",
                SUM(CASE WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."quantity"
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -tx."quantity"
                         ELSE 0 END)::bigint AS quantity,
                SUM(CASE WHEN tx."weight"::text IN ('NaN','Infinity','-Infinity') THEN 0::numeric
                         WHEN tx."type" IN ('INBOUND', 'ADJUSTMENT') THEN tx."weight"::numeric
                         WHEN tx."type" IN ('OUTBOUND', 'TRANSFER') THEN -(tx."weight"::numeric)
                         ELSE 0::numeric END) AS weight,
                BOOL_OR(tx."weight"::text IN ('NaN','Infinity','-Infinity')) AS "invalidWeight",
                BOOL_OR(o."deletedAt" IS NOT NULL) AS "orderDeleted"
         FROM "order_inventory_transaction" tx
         JOIN "order" o ON o."id" = tx."orderId"
         WHERE tx."hubId" = $1 AND tx."deletedAt" IS NULL
         GROUP BY tx."orderId", o."orderCode", o."goodsDescription")
         SELECT "orderId", "orderCode", "goodsDescription", quantity::text AS "stockQuantity",
                CASE WHEN "invalidWeight" OR ABS(weight) >= 1000000000000000000::numeric THEN 'NaN'
                     ELSE weight::numeric(30,12)::text END AS "stockWeightKg", "orderDeleted"
         FROM balances WHERE quantity <> 0 OR weight <> 0 OR "invalidWeight"`,
        [hubId],
      );
      const openingLots: Array<{
        orderId: number;
        quantity: string;
        weightKg: string;
      }> = [];
      const invalidCodes = new Map<string, string>();
      for (const row of balances) {
        const quantity = BigInt(row.stockQuantity);
        const weightKg = String(row.stockWeightKg);
        const weight = Number(weightKg);
        if (row.orderDeleted) {
          invalidCodes.set(
            row.orderCode,
            'Đơn đã xóa nhưng vẫn còn tồn tại Hub.',
          );
        } else if (quantity < 0n || !Number.isFinite(weight) || weight < 0) {
          invalidCodes.set(
            row.orderCode,
            `Tồn âm hoặc khối lượng không hợp lệ: ${quantity} kiện, ${weightKg} kg.`,
          );
        } else if (quantity > 0n) {
          if (weight <= 0)
            invalidCodes.set(
              row.orderCode,
              `Còn ${quantity} kiện nhưng thiếu khối lượng.`,
            );
        } else if (weight > 0) {
          invalidCodes.set(
            row.orderCode,
            `Còn ${weightKg} kg nhưng số kiện bằng 0.`,
          );
        }
      }
      for (const row of balances) {
        if (!invalidCodes.has(row.orderCode) && Number(row.stockWeightKg) > 0) {
          openingLots.push({
            orderId: Number(row.orderId),
            quantity: String(row.stockQuantity),
            weightKg: String(row.stockWeightKg),
          });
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
      const exceptions = balances.filter((row: any) =>
        invalidCodes.has(row.orderCode),
      );
      for (let offset = 0; offset < exceptions.length; offset += 500) {
        const parameters: unknown[] = [];
        const values = exceptions
          .slice(offset, offset + 500)
          .map((row: any) => {
            const start = parameters.length;
            parameters.push(
              activationId,
              hubId,
              row.orderId,
              row.orderCode,
              row.stockQuantity,
              row.stockWeightKg,
              invalidCodes.get(row.orderCode),
            );
            return `($${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5}::bigint, $${start + 6}::numeric, $${start + 7})`;
          });
        await manager.query(
          `INSERT INTO "warehouse_storage_fee_opening_exception" ("activationId", "hubId", "orderId", "orderCode", "stockQuantity", "stockWeightKg", "message") VALUES ${values.join(', ')}`,
          parameters,
        );
      }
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
        exceptionCount: invalidCodes.size,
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
    if (fromDate < activation.activationDate) {
      throw new BadRequestException(
        `Chưa thể tính phí trước ngày Hub bắt đầu theo dõi (${activation.activationDate}).`,
      );
    }
    if (toDate > today) {
      throw new BadRequestException('Ngày kết thúc không được ở tương lai.');
    }

    const calculation = await this.rollup.calculateReport(
      scope.hubId,
      fromDate,
      toDate,
      today,
    );
    const search = query.search?.trim().toLocaleLowerCase();
    if (search) {
      const matches = (code: string) =>
        code.toLocaleLowerCase().includes(search);
      calculation.rows = calculation.rows.filter((row) =>
        matches(row.orderCode),
      );
      calculation.dailyCharges = calculation.dailyCharges.filter((row) =>
        matches(row.orderCode),
      );
      calculation.outboundAllocations = calculation.outboundAllocations.filter(
        (row) => matches(row.orderCode),
      );
      calculation.warnings = calculation.warnings.filter((row) =>
        matches(row.orderCode),
      );
    }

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
      dataMode: 'DAILY_ROLLUP_WITH_LIVE_TODAY',
    };
  }
}
