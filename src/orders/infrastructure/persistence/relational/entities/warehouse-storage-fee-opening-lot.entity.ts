import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Column,
  type Relation,
} from 'typeorm';
import { OrderEntity } from './order.entity';
import { HubEntity } from '../../../../../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { WarehouseStorageFeeActivationEntity } from './warehouse-storage-fee-activation.entity';

@Entity({ name: 'warehouse_storage_fee_opening_lot' })
@Index(
  'UQ_storage_fee_opening_lot_activation_order',
  ['activationId', 'orderId'],
  {
    unique: true,
  },
)
@Index('IDX_storage_fee_opening_lot_hub_order', ['hubId', 'orderId'])
export class WarehouseStorageFeeOpeningLotEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  activationId: number;

  @ManyToOne(() => WarehouseStorageFeeActivationEntity, {
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'activationId' })
  activation: Relation<WarehouseStorageFeeActivationEntity>;

  @Column({ type: 'int' })
  hubId: number;

  @ManyToOne(() => HubEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'hubId' })
  hub: Relation<HubEntity>;

  @Column({ type: 'int' })
  orderId: number;

  @ManyToOne(() => OrderEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'orderId' })
  order: Relation<OrderEntity>;

  @Column({ type: 'bigint' })
  openingQuantity: string;

  @Column({ type: 'numeric', precision: 30, scale: 12 })
  openingWeightKg: string;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
