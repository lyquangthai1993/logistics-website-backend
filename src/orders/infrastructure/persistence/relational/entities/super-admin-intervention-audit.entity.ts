import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Immutable, detailed record of a SUPER_ADMIN intervention. */
@Entity({ name: 'super_admin_intervention_audit' })
@Index('IDX_super_admin_audit_subject', ['entityType', 'subjectId', 'createdAt'])
export class SuperAdminInterventionAuditEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 24 })
  entityType: 'ORDER' | 'TRIP' | 'INVENTORY_TRANSACTION';

  @Column({ type: 'int' })
  subjectId: number;

  @Column({ type: 'varchar', length: 100 })
  subjectCode: string;

  @Column({ type: 'varchar', length: 40 })
  action: string;

  @Column({ type: 'int' })
  actorUserId: number;

  @Column({ type: 'varchar', length: 255 })
  actorEmail: string;

  @Column({ type: 'varchar', length: 32, default: 'SUPER_ADMIN' })
  actorRole: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'jsonb' })
  beforeData: Record<string, unknown>;

  @Column({ type: 'jsonb' })
  afterData: Record<string, unknown>;

  @Column({ type: 'jsonb', nullable: true })
  impact: Record<string, unknown> | null;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;
}
