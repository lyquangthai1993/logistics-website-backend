import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { RoleEnum } from '../roles/roles.enum';
import { UserEntity } from '../users/infrastructure/persistence/relational/entities/user.entity';
import { OrderEntity } from './infrastructure/persistence/relational/entities/order.entity';
import { TripEntity } from '../trips/infrastructure/persistence/relational/entities/trip.entity';
import {
  InventoryTransactionType,
  OrderInventoryTransactionEntity,
} from './infrastructure/persistence/relational/entities/order-inventory-transaction.entity';
import {
  OrderActivityAction,
  OrderActivityLogEntity,
} from './infrastructure/persistence/relational/entities/order-activity-log.entity';
import { OrderActivityLogService } from './order-activity-log.service';
import { OrdersService } from './orders.service';
import { SuperAdminInterventionAuditEntity } from './infrastructure/persistence/relational/entities/super-admin-intervention-audit.entity';
import { InterventionEntityType } from './dto/super-admin-intervention.dto';

const ORDER_STATUSES = [
  'DRAFT', 'PENDING_FLEET', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'NO_VEHICLE', 'CANCELLED',
  'PENDING', 'WAITING', 'PENDING_INBOUND', 'INBOUND', 'STORED', 'LUU_KHO', 'IN_WAREHOUSE',
  'COMPLETED_INBOUND', 'OUT_FOR_DELIVERY', 'COMPLETED_OUTBOUND', 'PARTIALLY_DELIVERED',
];
const TRIP_STATUSES = ['PENDING', 'WAITING', 'CONFIRMED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'];
const ORDER_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_FLEET'],
  PENDING_FLEET: ['ASSIGNED', 'NO_VEHICLE'],
  NO_VEHICLE: ['PENDING_FLEET', 'ASSIGNED'],
  ASSIGNED: ['IN_TRANSIT', 'CANCELLED'],
  IN_TRANSIT: ['DELIVERED'],
};
const TRIP_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['CONFIRMED'],
  WAITING: ['CONFIRMED'],
  CONFIRMED: ['IN_TRANSIT', 'COMPLETED'],
  IN_TRANSIT: ['COMPLETED'],
};
const ENTITY_TYPES: InterventionEntityType[] = ['ORDER', 'TRIP', 'INVENTORY_TRANSACTION'];

@Injectable()
export class SuperAdminInterventionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly orderActivityLog: OrderActivityLogService,
    private readonly ordersService: OrdersService,
  ) {}

  private assertSuperAdmin(actor: UserEntity) {
    const role = actor?.role as any;
    const id = Number(role?.id ?? role ?? 0);
    const name = String(role?.name ?? role ?? '').toUpperCase();
    if (id !== RoleEnum.SUPER_ADMIN && name !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Tài khoản hiện tại không thể thực hiện thao tác này.');
    }
  }

  private actorInfo(actor: UserEntity) {
    const id = Number(actor?.id);
    const email = String((actor as any)?.email ?? '').trim();
    if (!id || !email) throw new BadRequestException('Không xác định được tài khoản thực hiện.');
    return { id, email };
  }

  private requireReason(reason?: string) {
    const value = reason?.trim();
    if (!value || value.length < 5) {
      throw new UnprocessableEntityException('Vui lòng nhập lý do tối thiểu 5 ký tự.');
    }
    return value;
  }

  async search(type: InterventionEntityType, query: string) {
    this.assertEntityType(type);
    const q = query.trim().slice(0, 100);
    if (q.length < 2) throw new BadRequestException('Nhập ít nhất 2 ký tự để tra cứu.');
    const like = `%${q}%`;
    if (type === 'ORDER') {
      const rows = await this.dataSource.getRepository(OrderEntity).createQueryBuilder('o')
        .withDeleted().where('o.orderCode ILIKE :like OR o.route ILIKE :like OR o.goodsDescription ILIKE :like', { like })
        .orderBy('o.updatedAt', 'DESC').take(30).getMany();
      return rows.map((o) => ({ id: o.id, type, code: o.orderCode, title: o.goodsDescription || 'Đơn hàng', subtitle: o.route, status: o.status, deleted: !!o.deletedAt, updatedAt: o.updatedAt }));
    }
    if (type === 'TRIP') {
      const rows = await this.dataSource.getRepository(TripEntity).createQueryBuilder('t')
        .withDeleted().leftJoinAndSelect('t.order', 'o')
        .where('t.tripCode ILIKE :like OR o.orderCode ILIKE :like OR t.licensePlate ILIKE :like', { like })
        .orderBy('t.updatedAt', 'DESC').take(30).getMany();
      return rows.map((t) => ({ id: t.id, type, code: t.tripCode || `Chuyến #${t.id}`, title: t.order?.orderCode || 'Đơn hàng liên quan', subtitle: [t.licensePlate, t.driverName].filter(Boolean).join(' · '), status: t.status, deleted: !!t.deletedAt, updatedAt: t.updatedAt }));
    }
    const rows = await this.dataSource.getRepository(OrderInventoryTransactionEntity).createQueryBuilder('tx')
      .withDeleted().leftJoinAndSelect('tx.order', 'o')
      .where('tx.invoiceCode ILIKE :like OR o.orderCode ILIKE :like OR tx.tripCode ILIKE :like', { like })
      .orderBy('tx.createdAt', 'DESC').take(30).getMany();
    return rows.map((tx) => ({ id: tx.id, type, code: tx.invoiceCode || `Giao dịch #${tx.id}`, title: tx.order?.orderCode || 'Đơn hàng liên quan', subtitle: `${tx.type} · ${tx.quantity} kiện`, status: tx.deletedAt ? 'Đã xóa mềm' : tx.type, deleted: !!tx.deletedAt, updatedAt: tx.createdAt }));
  }

  async detail(type: InterventionEntityType, id: number) {
    this.assertEntityType(type);
    if (type === 'ORDER') {
      const order = await this.dataSource.getRepository(OrderEntity).findOne({ where: { id }, withDeleted: true });
      if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
      const [trips, transactions] = await Promise.all([
        this.dataSource.getRepository(TripEntity).createQueryBuilder('t').withDeleted().leftJoinAndSelect('t.originHub', 'originHub').leftJoinAndSelect('t.destinationHub', 'destinationHub').where('t.orderId = :id', { id }).orderBy('t.createdAt', 'DESC').getMany(),
        this.dataSource.getRepository(OrderInventoryTransactionEntity).createQueryBuilder('tx').withDeleted().leftJoinAndSelect('tx.hub', 'hub').where('tx.orderId = :id', { id }).orderBy('tx.createdAt', 'DESC').getMany(),
      ]);
      return { type, subject: order, trips, transactions };
    }
    if (type === 'TRIP') {
      const trip = await this.dataSource.getRepository(TripEntity).findOne({ where: { id }, relations: ['order', 'originHub', 'destinationHub'], withDeleted: true });
      if (!trip) throw new NotFoundException('Không tìm thấy dòng chuyến.');
      return { type, subject: trip };
    }
    const transaction = await this.dataSource.getRepository(OrderInventoryTransactionEntity).findOne({ where: { id }, relations: ['order', 'hub'], withDeleted: true });
    if (!transaction) throw new NotFoundException('Không tìm thấy giao dịch tồn kho.');
    return { type, subject: transaction };
  }

  async audit(type: InterventionEntityType, id: number) {
    this.assertEntityType(type);
    return this.dataSource.getRepository(SuperAdminInterventionAuditEntity).find({
      where: { entityType: type, subjectId: id }, order: { createdAt: 'DESC' }, take: 100,
    });
  }

  async preview(type: InterventionEntityType, id: number, action: string, changes: Record<string, unknown> | undefined, reason: string) {
    this.requireReason(reason);
    const current = await this.detail(type, id);
    const subject = current.subject as any;
    const related = current as any;
    const before = this.previewFields(type, subject);
    const after = { ...before, ...(changes ?? {}) };
    const impact = type === 'ORDER'
      ? { linkedTrips: related.trips?.length ?? 0, inventoryTransactions: related.transactions?.length ?? 0 }
      : type === 'TRIP'
        ? { relatedOrder: subject.order?.orderCode ?? null }
        : { relatedOrder: subject.order?.orderCode ?? null, hub: subject.hub?.name ?? null };
    return { type, subjectId: id, subjectCode: this.subjectCode(type, subject), action, before, after, impact, reasonRequired: true };
  }

  private previewFields(type: InterventionEntityType, subject: any) {
    if (type === 'ORDER') return { orderCode: subject.orderCode, status: subject.status, totalQuantity: subject.totalQuantity, totalWeight: subject.totalWeight, totalVolume: subject.totalVolume, goodsDescription: subject.goodsDescription, route: subject.route, notes: subject.notes };
    if (type === 'TRIP') return { tripCode: subject.tripCode, status: subject.status, licensePlate: subject.licensePlate, driverName: subject.driverName, pickupDate: subject.pickupDate, estimatedDeliveryDate: subject.estimatedDeliveryDate, notes: subject.notes };
    return { invoiceCode: subject.invoiceCode, type: subject.type, quantity: subject.quantity, remainingQuantity: subject.remainingQuantity, weight: subject.weight, volume: subject.volume, destination: subject.destination, notes: subject.notes, deletedAt: subject.deletedAt };
  }

  private subjectCode(type: InterventionEntityType, subject: any) {
    if (type === 'ORDER') return subject.orderCode;
    if (type === 'TRIP') return subject.tripCode || `TRIP-${subject.id}`;
    return subject.invoiceCode || `TX-${subject.id}`;
  }

  async updateOrder(id: number, body: Record<string, any>, actor: UserEntity, bearerToken?: string) {
    this.assertSuperAdmin(actor);
    this.actorInfo(actor);
    const reason = this.requireReason(body.reason);
    const { reason: _reason, ...changes } = body;
    const result = await this.ordersService.adminOverride(id, { ...changes, auditReason: reason } as any, actor, bearerToken, true);
    // adminOverride records its detailed audit inside the same TypeORM transaction.
    return result;
  }

  async transition(type: 'ORDER' | 'TRIP', id: number, status: string, reason: string, actor: UserEntity) {
    this.assertSuperAdmin(actor);
    const cleanReason = this.requireReason(reason);
    const transitions = type === 'ORDER' ? ORDER_TRANSITIONS : TRIP_TRANSITIONS;
    const allowedStatuses = type === 'ORDER' ? ORDER_STATUSES : TRIP_STATUSES;
    if (!allowedStatuses.includes(status)) throw new BadRequestException('Trạng thái được chọn không hợp lệ.');
    const actorInfo = this.actorInfo(actor);
    return this.dataSource.transaction(async (manager) => {
      if (type === 'ORDER') {
        const orderRepo = manager.getRepository(OrderEntity);
        const rows = await manager.query('SELECT id FROM "order" WHERE id = $1 FOR UPDATE', [id]);
        if (!rows.length) throw new NotFoundException('Không tìm thấy đơn hàng.');
        const order = await orderRepo.findOneByOrFail({ id });
        if (!(transitions[order.status] ?? []).includes(status)) throw new BadRequestException(`Không thể chuyển từ ${order.status} sang ${status} theo luồng nghiệp vụ.`);
        const before = { status: order.status };
        order.status = status;
        await orderRepo.save(order);
        await this.writeAudit(manager, { type, id, code: order.orderCode, action: 'STATUS_TRANSITION', actorInfo, reason: cleanReason, before, after: { status }, impact: null });
        await this.writeActivity(manager, order, actor, cleanReason, before, { status });
        return order;
      }
      const tripRepo = manager.getRepository(TripEntity);
      const rows = await manager.query('SELECT id FROM "trip" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE', [id]);
      if (!rows.length) throw new NotFoundException('Không tìm thấy dòng chuyến.');
      const trip = await tripRepo.findOne({ where: { id }, relations: ['order'] });
      if (!trip) throw new NotFoundException('Không tìm thấy dòng chuyến.');
      if (!(transitions[trip.status] ?? []).includes(status)) throw new BadRequestException(`Không thể chuyển từ ${trip.status} sang ${status} theo luồng nghiệp vụ.`);
      const before = { status: trip.status };
      trip.status = status;
      await tripRepo.save(trip);
      await this.writeAudit(manager, { type, id, code: trip.tripCode || `TRIP-${id}`, action: 'STATUS_TRANSITION', actorInfo, reason: cleanReason, before, after: { status }, impact: null });
      if (trip.order) await this.writeActivity(manager, trip.order, actor, cleanReason, { tripCode: trip.tripCode, status: before.status }, { tripCode: trip.tripCode, status });
      return trip;
    });
  }

  async forceStatus(type: 'ORDER' | 'TRIP', id: number, status: string, reason: string, actor: UserEntity) {
    this.assertSuperAdmin(actor);
    const cleanReason = this.requireReason(reason);
    const allowedStatuses = type === 'ORDER' ? ORDER_STATUSES : TRIP_STATUSES;
    if (!allowedStatuses.includes(status)) throw new BadRequestException('Trạng thái được chọn không hợp lệ.');
    const actorInfo = this.actorInfo(actor);
    return this.dataSource.transaction(async (manager) => {
      const table = type === 'ORDER' ? 'order' : 'trip';
      const rows = await manager.query(`SELECT id FROM "${table}" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE`, [id]);
      if (!rows.length) throw new NotFoundException(type === 'ORDER' ? 'Không tìm thấy đơn hàng.' : 'Không tìm thấy dòng chuyến.');
      const subject: any = type === 'ORDER'
        ? await manager.getRepository(OrderEntity).findOne({ where: { id } })
        : await manager.getRepository(TripEntity).findOne({ where: { id }, relations: ['order'] });
      if (!subject) throw new NotFoundException('Không tìm thấy đối tượng cần xử lý.');
      const before = { status: subject.status };
      subject.status = status;
      if (type === 'ORDER') await manager.getRepository(OrderEntity).save(subject as OrderEntity);
      else await manager.getRepository(TripEntity).save(subject as TripEntity);
      const impact = type === 'ORDER' ? await this.currentOrderImpact(manager, id) : { relatedOrder: subject.order?.orderCode ?? null };
      await this.writeAudit(manager, { type, id, code: type === 'ORDER' ? subject.orderCode : subject.tripCode || `TRIP-${id}`, action: 'STATUS_FORCE_SET', actorInfo, reason: cleanReason, before, after: { status }, impact });
      if (type === 'ORDER') await this.writeActivity(manager, subject, actor, cleanReason, before, { status, impact });
      else if (subject.order) await this.writeActivity(manager, subject.order, actor, cleanReason, { tripCode: subject.tripCode, status: before.status }, { tripCode: subject.tripCode, status });
      return { subject, impact };
    });
  }

  async updateTrip(id: number, body: Record<string, any>, actor: UserEntity) {
    this.assertSuperAdmin(actor);
    const reason = this.requireReason(body.reason);
    const actorInfo = this.actorInfo(actor);
    const allowed = ['licensePlate', 'driverName', 'pickupDate', 'pickupTime', 'estimatedDeliveryDate', 'notes'];
    const changes = Object.fromEntries(Object.entries(body).filter(([key]) => allowed.includes(key)));
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query('SELECT id FROM "trip" WHERE id = $1 AND "deletedAt" IS NULL FOR UPDATE', [id]);
      if (!rows.length) throw new NotFoundException('Không tìm thấy dòng chuyến.');
      const repo = manager.getRepository(TripEntity);
      const trip = await repo.findOne({ where: { id }, relations: ['order'] });
      if (!trip) throw new NotFoundException('Không tìm thấy dòng chuyến.');
      const before = this.previewFields('TRIP', trip);
      Object.assign(trip, changes);
      const saved = await repo.save(trip);
      const after = this.previewFields('TRIP', saved);
      await this.writeAudit(manager, { type: 'TRIP', id, code: trip.tripCode || `TRIP-${id}`, action: 'UPDATE_FIELDS', actorInfo, reason, before, after, impact: { relatedOrder: trip.order?.orderCode ?? null } });
      if (trip.order) await this.writeActivity(manager, trip.order, actor, reason, { tripCode: trip.tripCode, ...before }, { tripCode: trip.tripCode, ...after });
      return saved;
    });
  }

  async updateTransaction(id: number, body: Record<string, any>, actor: UserEntity, operation: 'UPDATE_FIELDS' | 'SOFT_DELETE' | 'RESTORE') {
    this.assertSuperAdmin(actor);
    const reason = this.requireReason(body.reason);
    const actorInfo = this.actorInfo(actor);
    return this.dataSource.transaction(async (manager) => {
      const txLocks = await manager.query('SELECT id FROM "order_inventory_transaction" WHERE id = $1 FOR UPDATE', [id]);
      if (!txLocks.length) throw new NotFoundException('Không tìm thấy giao dịch tồn kho.');
      const repo = manager.getRepository(OrderInventoryTransactionEntity);
      const tx = await repo.findOne({ where: { id }, relations: ['order', 'hub'], withDeleted: true });
      if (!tx) throw new NotFoundException('Không tìm thấy giao dịch tồn kho.');
      const locked = await manager.query('SELECT id FROM "order" WHERE TRIM("orderCode") = $1 AND "deletedAt" IS NULL ORDER BY id FOR UPDATE', [tx.order?.orderCode?.trim()]);
      const siblingIds = locked.map((row: { id: number }) => Number(row.id));
      if (!siblingIds.length) throw new NotFoundException('Không tìm thấy đơn hàng liên quan.');
      const before = { ...this.previewFields('INVENTORY_TRANSACTION', tx), deletedAt: tx.deletedAt };
      if (operation === 'SOFT_DELETE') {
        if (tx.deletedAt) throw new BadRequestException('Giao dịch đã được xóa mềm.');
        tx.deletedAt = new Date();
      } else if (operation === 'RESTORE') {
        if (!tx.deletedAt) throw new BadRequestException('Giao dịch này vẫn đang hoạt động.');
        tx.deletedAt = null;
      } else {
        if (tx.deletedAt) throw new BadRequestException('Hãy khôi phục giao dịch trước khi chỉnh sửa.');
        if (body.quantity !== undefined && body.quantity < 0 && tx.type !== InventoryTransactionType.ADJUSTMENT) {
          throw new UnprocessableEntityException('Chỉ giao dịch điều chỉnh mới được phép ghi số kiện âm.');
        }
        for (const key of ['quantity', 'notes', 'destination', 'licensePlate', 'driverName'] as const) {
          if (body[key] !== undefined) (tx as any)[key] = body[key];
        }
        if (body.totalWeight !== undefined) tx.weight = body.totalWeight;
        if (body.totalVolume !== undefined) tx.volume = body.totalVolume;
      }
      await repo.save(tx);
      const active = await repo.find({ where: { orderId: In(siblingIds) }, order: { createdAt: 'ASC', id: 'ASC' } });
      const inbound = active.filter((row) => row.type === InventoryTransactionType.INBOUND || row.type === InventoryTransactionType.ADJUSTMENT).reduce((sum, row) => sum + Number(row.quantity || 0), 0);
      const outbound = active.filter((row) => row.type === InventoryTransactionType.OUTBOUND || row.type === InventoryTransactionType.TRANSFER).reduce((sum, row) => sum + Number(row.quantity || 0), 0);
      if (inbound < outbound) throw new UnprocessableEntityException(`Thay đổi này làm tồn khả dụng âm (${inbound - outbound} kiện).`);
      const remaining = inbound - outbound;
      const status = inbound === 0 ? 'PENDING' : remaining === 0 && outbound > 0 ? 'COMPLETED_OUTBOUND' : outbound > 0 ? 'PARTIALLY_DELIVERED' : 'STORED';
      const orderRepo = manager.getRepository(OrderEntity);
      for (const siblingId of siblingIds) await orderRepo.update(siblingId, { totalQuantity: inbound, inboundQuantity: inbound, outboundQuantity: outbound, remainingQuantity: remaining, status, updatedAt: new Date() });
      const after = { ...this.previewFields('INVENTORY_TRANSACTION', tx), deletedAt: tx.deletedAt, linkedOrders: siblingIds.length, inboundQuantity: inbound, outboundQuantity: outbound, remainingQuantity: remaining, orderStatus: status };
      await this.writeAudit(manager, { type: 'INVENTORY_TRANSACTION', id, code: tx.invoiceCode || `TX-${id}`, action: operation, actorInfo, reason, before, after, impact: { affectedOrders: siblingIds.length, inboundQuantity: inbound, outboundQuantity: outbound, remainingQuantity: remaining } });
      if (tx.order) {
        await this.writeActivity(manager, tx.order, actor, reason, before, after, operation === 'SOFT_DELETE' ? OrderActivityAction.TRANSACTION_DELETED : operation === 'RESTORE' ? OrderActivityAction.TRANSACTION_RESTORED : OrderActivityAction.TRANSACTION_UPDATED);
      }
      return { transaction: tx, inventory: { inboundQuantity: inbound, outboundQuantity: outbound, remainingQuantity: remaining, status } };
    });
  }

  private async currentOrderImpact(manager: EntityManager, orderId: number) {
    const [trips, transactions, siblingOrders] = await Promise.all([
      manager.getRepository(TripEntity).count({ where: { orderId } }),
      manager.getRepository(OrderInventoryTransactionEntity).count({ where: { orderId }, withDeleted: true }),
      manager.query('SELECT id FROM "order" WHERE "id" = $1 OR "orderCode" = (SELECT "orderCode" FROM "order" WHERE id = $1)', [orderId]),
    ]);
    return { linkedTrips: trips, inventoryTransactions: transactions, relatedOrders: siblingOrders.length };
  }

  private assertEntityType(type: string): asserts type is InterventionEntityType {
    if (!ENTITY_TYPES.includes(type as InterventionEntityType)) {
      throw new BadRequestException('Loại đối tượng cần tra cứu không hợp lệ.');
    }
  }

  private async writeAudit(manager: EntityManager, input: { type: InterventionEntityType; id: number; code: string; action: string; actorInfo: { id: number; email: string }; reason: string; before: Record<string, unknown>; after: Record<string, unknown>; impact: Record<string, unknown> | null }) {
    const repo = manager.getRepository(SuperAdminInterventionAuditEntity);
    await repo.save(repo.create({ entityType: input.type, subjectId: input.id, subjectCode: input.code, action: input.action, actorUserId: input.actorInfo.id, actorEmail: input.actorInfo.email, actorRole: 'SUPER_ADMIN', reason: input.reason, beforeData: input.before, afterData: input.after, impact: input.impact }));
  }

  private async writeActivity(manager: EntityManager, order: OrderEntity, actor: UserEntity, reason: string, before: Record<string, unknown>, after: Record<string, unknown>, action: OrderActivityAction = OrderActivityAction.ORDER_UPDATED) {
    const info = this.actorInfo(actor);
    await this.orderActivityLog.logActivity({
      orderId: order.id, orderCode: order.orderCode, action,
      actorUserId: info.id, actorEmail: info.email, actorRole: 'SUPER_ADMIN',
      hubId: Number(order.currentHubId ?? order.originHubId ?? order.destinationHubId ?? actor.hubId ?? 0),
      hubName: order.originHub || 'Hub', reason, oldValues: before, newValues: after,
    }, manager);
  }
}
