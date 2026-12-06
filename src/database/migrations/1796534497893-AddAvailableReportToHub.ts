import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAvailableReportToHub1796534497893 implements MigrationInterface {
  name = 'AddAvailableReportToHub1796534497893';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "hub"
        ADD COLUMN IF NOT EXISTS "available_report" boolean NOT NULL DEFAULT false;
    `);
    await queryRunner.query(`
      UPDATE "hub"
      SET "available_report" = (
        "deletedAt" IS NULL
        AND "code" IN ('HUB-HCM-01', 'HUB-HYN-02')
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "hub"
        DROP COLUMN IF EXISTS "available_report";
    `);
  }
}
