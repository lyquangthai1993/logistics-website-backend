import { MigrationInterface, QueryRunner } from 'typeorm';

/** Persistent daily checkpoints and invalidation for edited ledger history. */
export class CreateStorageFeeDailyRollup1797000000000 implements MigrationInterface {
  name = 'CreateStorageFeeDailyRollup1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX "IDX_storage_fee_ledger_hub_created" ON "order_inventory_transaction" ("hubId", "createdAt", "id")
      WHERE "deletedAt" IS NULL
    `);
    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_daily_rollup" (
        "hubId" integer NOT NULL REFERENCES "hub"("id") ON DELETE RESTRICT,
        "reportDate" date NOT NULL,
        "transactionWatermark" bigint NOT NULL DEFAULT 0,
        "checkpoint" jsonb NOT NULL,
        "dayResult" jsonb NOT NULL,
        "calculatedAt" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("hubId", "reportDate")
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_rollup_dirty" (
        "hubId" integer PRIMARY KEY REFERENCES "hub"("id") ON DELETE CASCADE,
        "dirtyFrom" date NOT NULL
      )
    `);
    await queryRunner.query(`
      CREATE FUNCTION storage_fee_mark_ledger_dirty() RETURNS trigger AS $$
      DECLARE changed record;
      BEGIN
        -- Include both sides of a moved transaction, and acquire Hub rows in a
        -- stable order when a transaction moves across Hubs.
        FOR changed IN
          SELECT hub_id, min(day) AS day FROM (
            SELECT CASE WHEN TG_OP <> 'INSERT' THEN OLD."hubId" END AS hub_id,
                   CASE WHEN TG_OP <> 'INSERT' THEN ((OLD."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date END AS day
            UNION ALL
            SELECT CASE WHEN TG_OP <> 'DELETE' THEN NEW."hubId" END,
                   CASE WHEN TG_OP <> 'DELETE' THEN ((NEW."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date END
          ) changes WHERE hub_id IS NOT NULL AND day IS NOT NULL
          GROUP BY hub_id ORDER BY hub_id
        LOOP
          IF EXISTS (SELECT 1 FROM warehouse_storage_fee_activation WHERE "hubId" = changed.hub_id) THEN
            INSERT INTO warehouse_storage_fee_rollup_dirty ("hubId", "dirtyFrom")
            VALUES (changed.hub_id, changed.day)
            ON CONFLICT ("hubId") DO UPDATE
              SET "dirtyFrom" = LEAST(warehouse_storage_fee_rollup_dirty."dirtyFrom", EXCLUDED."dirtyFrom");
          END IF;
        END LOOP;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_ledger_dirty
      AFTER INSERT OR DELETE OR UPDATE OF "hubId", "orderId", "type", "quantity", "weight", "createdAt", "deletedAt", "invoiceCode", "tripCode"
      ON "order_inventory_transaction" FOR EACH ROW EXECUTE FUNCTION storage_fee_mark_ledger_dirty()
    `);
    await queryRunner.query(`
      CREATE FUNCTION storage_fee_mark_config_dirty() RETURNS trigger AS $$
      DECLARE changed record;
      BEGIN
        FOR changed IN
          SELECT hub_id, min(day) AS day FROM (
            SELECT CASE WHEN TG_OP <> 'INSERT' THEN OLD."hubId" END AS hub_id,
                   CASE WHEN TG_OP <> 'INSERT' THEN OLD."effectiveFrom" END AS day
            UNION ALL
            SELECT CASE WHEN TG_OP <> 'DELETE' THEN NEW."hubId" END,
                   CASE WHEN TG_OP <> 'DELETE' THEN NEW."effectiveFrom" END
          ) changes WHERE hub_id IS NOT NULL AND day IS NOT NULL
          GROUP BY hub_id ORDER BY hub_id
        LOOP
          IF EXISTS (SELECT 1 FROM warehouse_storage_fee_activation WHERE "hubId" = changed.hub_id) THEN
            INSERT INTO warehouse_storage_fee_rollup_dirty ("hubId", "dirtyFrom")
            VALUES (changed.hub_id, changed.day)
            ON CONFLICT ("hubId") DO UPDATE
              SET "dirtyFrom" = LEAST(warehouse_storage_fee_rollup_dirty."dirtyFrom", EXCLUDED."dirtyFrom");
          END IF;
        END LOOP;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_config_dirty
      AFTER INSERT OR DELETE OR UPDATE OF "hubId", "effectiveFrom", "feePerTonDay", "freeDays"
      ON "warehouse_storage_fee_config_version" FOR EACH ROW EXECUTE FUNCTION storage_fee_mark_config_dirty()
    `);
    await queryRunner.query(`
      CREATE FUNCTION storage_fee_mark_order_dirty() RETURNS trigger AS $$
      DECLARE changed record;
      BEGIN
        IF OLD."orderCode" IS NOT DISTINCT FROM NEW."orderCode"
          AND OLD."goodsDescription" IS NOT DISTINCT FROM NEW."goodsDescription" THEN
          RETURN NULL;
        END IF;
        FOR changed IN
          SELECT hub_id, min(day) AS day FROM (
            SELECT tx."hubId" AS hub_id,
              ((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day
              FROM "order_inventory_transaction" tx WHERE tx."orderId" = NEW.id
            UNION ALL
            SELECT a."hubId", a."activationDate" FROM "warehouse_storage_fee_opening_lot" l
              JOIN "warehouse_storage_fee_activation" a ON a.id = l."activationId" WHERE l."orderId" = NEW.id
          ) changes WHERE hub_id IS NOT NULL GROUP BY hub_id ORDER BY hub_id
        LOOP
          IF EXISTS (SELECT 1 FROM "warehouse_storage_fee_activation" WHERE "hubId" = changed.hub_id) THEN
            INSERT INTO "warehouse_storage_fee_rollup_dirty" ("hubId", "dirtyFrom") VALUES (changed.hub_id, changed.day)
            ON CONFLICT ("hubId") DO UPDATE SET "dirtyFrom" = LEAST("warehouse_storage_fee_rollup_dirty"."dirtyFrom", EXCLUDED."dirtyFrom");
          END IF;
        END LOOP;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_order_dirty AFTER UPDATE OF "orderCode", "goodsDescription" ON "order"
      FOR EACH ROW EXECUTE FUNCTION storage_fee_mark_order_dirty()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP TRIGGER IF EXISTS storage_fee_order_dirty ON "order"',
    );
    await queryRunner.query(
      'DROP FUNCTION IF EXISTS storage_fee_mark_order_dirty()',
    );
    await queryRunner.query(
      'DROP TRIGGER IF EXISTS storage_fee_config_dirty ON "warehouse_storage_fee_config_version"',
    );
    await queryRunner.query(
      'DROP FUNCTION IF EXISTS storage_fee_mark_config_dirty()',
    );
    await queryRunner.query(
      'DROP TRIGGER IF EXISTS storage_fee_ledger_dirty ON "order_inventory_transaction"',
    );
    await queryRunner.query(
      'DROP FUNCTION IF EXISTS storage_fee_mark_ledger_dirty()',
    );
    await queryRunner.query(
      'DROP TABLE IF EXISTS "warehouse_storage_fee_rollup_dirty"',
    );
    await queryRunner.query(
      'DROP TABLE IF EXISTS "warehouse_storage_fee_daily_rollup"',
    );
    await queryRunner.query(
      'DROP INDEX IF EXISTS "IDX_storage_fee_ledger_hub_created"',
    );
  }
}
