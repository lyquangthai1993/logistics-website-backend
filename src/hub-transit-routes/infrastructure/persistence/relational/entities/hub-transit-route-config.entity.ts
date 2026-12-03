import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  type Relation,
} from 'typeorm';
import { AbstractBaseEntity } from '../../../../../utils/abstract-base.entity';
import { HubEntity } from '../../../../../hubs/infrastructure/persistence/relational/entities/hub.entity';

@Entity({ name: 'hub_transit_route_config' })
@Unique('UQ_hub_transit_route_config_hubs', ['originHubId', 'destinationHubId'])
@Check('CK_hub_transit_route_config_transit_days', '"transitDays" >= 1')
@Check(
  'CK_hub_transit_route_config_distinct_hubs',
  '"originHubId" <> "destinationHubId"',
)
export class HubTransitRouteConfigEntity extends AbstractBaseEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column({ type: 'int', nullable: false })
  originHubId: number;

  @ManyToOne(() => HubEntity, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'originHubId', foreignKeyConstraintName: 'FK_transit_route_origin_hub' })
  originHub: Relation<HubEntity>;

  @Index()
  @Column({ type: 'int', nullable: false })
  destinationHubId: number;

  @ManyToOne(() => HubEntity, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'destinationHubId', foreignKeyConstraintName: 'FK_transit_route_destination_hub' })
  destinationHub: Relation<HubEntity>;

  @Column({ type: 'int', nullable: false })
  transitDays: number;

  @Index()
  @Column({ type: Boolean, nullable: false, default: true })
  isActive: boolean;
}
