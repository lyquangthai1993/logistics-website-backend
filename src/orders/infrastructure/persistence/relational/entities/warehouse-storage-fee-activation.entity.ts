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
import { HubEntity } from '../../../../../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { UserEntity } from '../../../../../users/infrastructure/persistence/relational/entities/user.entity';

@Entity({ name: 'warehouse_storage_fee_activation' })
@Index('UQ_storage_fee_activation_hub', ['hubId'], { unique: true })
export class WarehouseStorageFeeActivationEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  hubId: number;

  @ManyToOne(() => HubEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'hubId' })
  hub: Relation<HubEntity>;

  @Column({ type: 'date' })
  activationDate: string;

  @Column({ type: 'int' })
  transactionWatermark: number;

  @Column({ type: 'int' })
  openingOrderCount: number;

  @Column({ type: 'bigint' })
  openingQuantity: string;

  @Column({ type: 'numeric', precision: 30, scale: 12 })
  openingWeightKg: string;

  @Column({ type: 'int', nullable: true })
  activatedByUserId: number | null;

  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'activatedByUserId' })
  activatedBy: Relation<UserEntity> | null;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  activatedAt: Date;
}
