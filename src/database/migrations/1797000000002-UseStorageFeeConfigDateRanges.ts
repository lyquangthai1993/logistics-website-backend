import { MigrationInterface, QueryRunner } from 'typeorm';

export class UseStorageFeeConfigDateRanges1797000000002 implements MigrationInterface {
  name = 'UseStorageFeeConfigDateRanges1797000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "warehouse_storage_fee_config_version"
        ADD COLUMN "fromDate" date,
        ADD COLUMN "toDate" date NULL
    `);
    await queryRunner.query(`
      UPDATE "warehouse_storage_fee_config_version"
         SET "fromDate" = "effectiveFrom"
    `);
    await queryRunner.query(`
      WITH ranges AS (
        SELECT id,
               LEAD("fromDate") OVER (PARTITION BY "hubId" ORDER BY "fromDate", id) AS next_from
          FROM "warehouse_storage_fee_config_version"
      )
      UPDATE "warehouse_storage_fee_config_version" config
         SET "toDate" = ranges.next_from - 1
        FROM ranges
       WHERE ranges.id = config.id AND ranges.next_from IS NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "warehouse_storage_fee_config_version"
        ALTER COLUMN "fromDate" SET NOT NULL,
        DROP CONSTRAINT "UQ_storage_fee_config_hub_effective",
        ADD CONSTRAINT "CHK_storage_fee_config_period"
          CHECK ("toDate" IS NULL OR "toDate" >= "fromDate")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_storage_fee_config_hub_from_date"
        ON "warehouse_storage_fee_config_version" ("hubId", "fromDate")
    `);
    await queryRunner.query(`
      CREATE FUNCTION storage_fee_sync_legacy_effective_date() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW."fromDate" IS NULL THEN NEW."fromDate" = NEW."effectiveFrom"; END IF;
          NEW."effectiveFrom" = NEW."fromDate";
        ELSIF NEW."fromDate" IS DISTINCT FROM OLD."fromDate" THEN
          NEW."effectiveFrom" = NEW."fromDate";
        ELSIF NEW."effectiveFrom" IS DISTINCT FROM OLD."effectiveFrom" THEN
          NEW."fromDate" = NEW."effectiveFrom";
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_sync_legacy_effective_date
      BEFORE INSERT OR UPDATE OF "fromDate", "effectiveFrom"
      ON "warehouse_storage_fee_config_version"
      FOR EACH ROW EXECUTE FUNCTION storage_fee_sync_legacy_effective_date()
    `);
    await queryRunner.query(`
      CREATE FUNCTION storage_fee_validate_config_period() RETURNS trigger AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(
          hashtext('warehouse-storage-fee-config:' || NEW."hubId"::text)
        );
        IF EXISTS (
          SELECT 1 FROM "warehouse_storage_fee_config_version" other
           WHERE other."hubId" = NEW."hubId"
             AND other."id" <> COALESCE(NEW."id", -1)
             AND daterange(other."fromDate", other."toDate", '[]')
                 && daterange(NEW."fromDate", NEW."toDate", '[]')
        ) THEN
          RAISE EXCEPTION 'Storage fee configuration ranges overlap for Hub %', NEW."hubId"
            USING ERRCODE = '23P01',
                  CONSTRAINT = 'EX_storage_fee_config_period_no_overlap';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_validate_config_period
      BEFORE INSERT OR UPDATE OF "hubId", "fromDate", "toDate"
      ON "warehouse_storage_fee_config_version"
      FOR EACH ROW EXECUTE FUNCTION storage_fee_validate_config_period()
    `);
    await queryRunner.query(`
      DROP TRIGGER IF EXISTS storage_fee_config_dirty
        ON "warehouse_storage_fee_config_version"
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION storage_fee_mark_config_dirty() RETURNS trigger AS $$
      DECLARE changed record;
      BEGIN
        FOR changed IN
          SELECT hub_id, min(day) AS day FROM (
            SELECT CASE WHEN TG_OP <> 'INSERT' THEN OLD."hubId" END AS hub_id,
                   CASE WHEN TG_OP <> 'INSERT' THEN OLD."fromDate" END AS day
            UNION ALL
            SELECT CASE WHEN TG_OP <> 'DELETE' THEN NEW."hubId" END,
                   CASE WHEN TG_OP <> 'DELETE' THEN NEW."fromDate" END
          ) changes WHERE hub_id IS NOT NULL AND day IS NOT NULL
          GROUP BY hub_id ORDER BY hub_id
        LOOP
          IF EXISTS (
            SELECT 1 FROM "warehouse_storage_fee_activation"
             WHERE "hubId" = changed.hub_id
          ) THEN
            INSERT INTO "warehouse_storage_fee_rollup_dirty" ("hubId", "dirtyFrom")
            VALUES (changed.hub_id, changed.day)
            ON CONFLICT ("hubId") DO UPDATE
              SET "dirtyFrom" = LEAST(
                "warehouse_storage_fee_rollup_dirty"."dirtyFrom",
                EXCLUDED."dirtyFrom"
              );
          END IF;
        END LOOP;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER storage_fee_config_dirty
      AFTER INSERT OR DELETE OR UPDATE OF "hubId", "fromDate", "toDate", "feePerTonDay", "freeDays"
      ON "warehouse_storage_fee_config_version"
      FOR EACH ROW EXECUTE FUNCTION storage_fee_mark_config_dirty()
    `);
  }

  public down(): Promise<void> {
    return Promise.reject(
      new Error(
        'Storage fee date ranges are retained as financial audit data; rollback application code without dropping this schema.',
      ),
    );
  }
}
