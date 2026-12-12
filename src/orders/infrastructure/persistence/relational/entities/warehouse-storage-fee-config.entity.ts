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

@Entity({ name: 'warehouse_storage_fee_config_version' })
@Index('UQ_storage_fee_config_hub_from_date', ['hubId', 'fromDate'], {
  unique: true,
})
export class WarehouseStorageFeeConfigEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'int' })
  hubId: number;

  @ManyToOne(() => HubEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'hubId' })
  hub: Relation<HubEntity>;

  @Column({ type: 'numeric', precision: 24, scale: 6 })
  feePerTonDay: string;

  @Column({ type: 'int' })
  freeDays: number;

  @Column({ type: 'date' })
  fromDate: string;

  @Column({ type: 'date', nullable: true })
  toDate: string | null;

  @Column({ type: 'int', nullable: true })
  changedByUserId: number | null;

  @ManyToOne(() => UserEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'changedByUserId' })
  changedBy: Relation<UserEntity> | null;

  @Column({ type: 'varchar', length: 24, default: 'SUPER_ADMIN' })
  source: 'SYSTEM_DEFAULT' | 'SUPER_ADMIN';

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  createdAt: Date;
}
