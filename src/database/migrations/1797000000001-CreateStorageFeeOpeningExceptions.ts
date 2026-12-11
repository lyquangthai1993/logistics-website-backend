import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStorageFeeOpeningExceptions1797000000001 implements MigrationInterface {
  name = 'CreateStorageFeeOpeningExceptions1797000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_opening_exception" (
        "id" SERIAL PRIMARY KEY,
        "activationId" integer NOT NULL REFERENCES "warehouse_storage_fee_activation"("id") ON DELETE RESTRICT,
        "hubId" integer NOT NULL REFERENCES "hub"("id") ON DELETE RESTRICT,
        "orderId" integer NOT NULL REFERENCES "order"("id") ON DELETE RESTRICT,
        "orderCode" varchar(255) NOT NULL,
        "stockQuantity" bigint NOT NULL,
        "stockWeightKg" numeric(30,12) NOT NULL,
        "message" text NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_storage_fee_opening_exception_order" UNIQUE ("activationId", "orderId")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_storage_fee_opening_exception_hub" ON "warehouse_storage_fee_opening_exception" ("hubId", "orderCode")`,
    );
  }

  public async down(_queryRunner: QueryRunner): Promise<void> {
    throw new Error(
      'Preserve opening exception evidence; roll back application code instead.',
    );
  }
}
