import {
  Column,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { AbstractBaseEntity } from '../../../../../utils/abstract-base.entity';
import { VehicleEntity } from '../../../../../vehicles/infrastructure/persistence/relational/entities/vehicle.entity';

@Entity({
  name: 'hub',
})
export class HubEntity extends AbstractBaseEntity {
  static readonly REGIONS = ['MIỀN BẮC', 'MIỀN TRUNG', 'MIỀN NAM'] as const;

  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: String, unique: true, nullable: false })
  code: string;

  @Index()
  @Column({ type: String, unique: true, nullable: true })
  orderCodePrefix: string | null;

  @Column({ type: String, nullable: false })
  name: string;

  @Column({ type: String, nullable: false })
  city: string;

  @Index()
  @Column({ type: String, length: 20, nullable: true })
  region: (typeof HubEntity.REGIONS)[number] | null;

  @Column({ type: String, nullable: true })
  address: string | null;

  @Column({ type: String, nullable: true })
  contactPhone: string | null;

  @Column({ type: String, nullable: true })
  managerName: string | null;

  @Index()
  @Column({ type: 'int', nullable: false, default: 1 })
  level: number;

  @Index()
  @Column({ type: Boolean, nullable: false, default: true })
  isActive: boolean;

  @Column({
    name: 'available_report',
    type: Boolean,
    nullable: false,
    default: false,
  })
  availableReport: boolean;

  @OneToMany(() => VehicleEntity, (vehicle) => vehicle.hub)
  vehicles: Relation<VehicleEntity[]>;
}
