import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAvailableReportToHub1796534497893 implements MigrationInterface {
  name = 'AddAvailableReportToHub1796534497893';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "hub"
        ADD COLUMN IF NOT EXISTS "available_report" boolean NOT NULL DEFAULT false;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "hub"
        DROP COLUMN IF EXISTS "available_report";
    `);
  }
}
