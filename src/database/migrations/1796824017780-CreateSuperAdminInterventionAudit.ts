import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSuperAdminInterventionAudit1796824017780 implements MigrationInterface {
  name = 'CreateSuperAdminInterventionAudit1796824017780';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "super_admin_intervention_audit" (
        "id" SERIAL NOT NULL,
        "entityType" character varying(24) NOT NULL,
        "subjectId" integer NOT NULL,
        "subjectCode" character varying(100) NOT NULL,
        "action" character varying(40) NOT NULL,
        "actorUserId" integer NOT NULL,
        "actorEmail" character varying(255) NOT NULL,
        "actorRole" character varying(32) NOT NULL DEFAULT 'SUPER_ADMIN',
        "reason" text NOT NULL,
        "beforeData" jsonb NOT NULL,
        "afterData" jsonb NOT NULL,
        "impact" jsonb,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_super_admin_intervention_audit" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_super_admin_audit_subject"
      ON "super_admin_intervention_audit" ("entityType", "subjectId", "createdAt" DESC)
    `);
    await queryRunner.query(`
      CREATE FUNCTION prevent_super_admin_audit_mutation() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'super_admin_intervention_audit is append-only';
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TR_super_admin_audit_append_only"
      BEFORE UPDATE OR DELETE ON "super_admin_intervention_audit"
      FOR EACH ROW EXECUTE FUNCTION prevent_super_admin_audit_mutation()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER IF EXISTS "TR_super_admin_audit_append_only" ON "super_admin_intervention_audit"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS prevent_super_admin_audit_mutation()`);
    await queryRunner.query(`DROP TABLE IF EXISTS "super_admin_intervention_audit"`);
  }
}
