import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateWarehouseStorageFeeTables1796824017781 implements MigrationInterface {
  name = 'CreateWarehouseStorageFeeTables1796824017781';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_config_version" (
        "id" SERIAL PRIMARY KEY,
        "hubId" integer NOT NULL,
        "feePerTonDay" numeric(24,6) NOT NULL,
        "freeDays" integer NOT NULL,
        "effectiveFrom" date NOT NULL,
        "changedByUserId" integer NULL,
        "source" character varying(24) NOT NULL DEFAULT 'SUPER_ADMIN',
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "FK_storage_fee_config_hub" FOREIGN KEY ("hubId") REFERENCES "hub"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_storage_fee_config_user" FOREIGN KEY ("changedByUserId") REFERENCES "user"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_storage_fee_config_rate_nonnegative" CHECK ("feePerTonDay" >= 0),
        CONSTRAINT "CHK_storage_fee_config_free_days_nonnegative" CHECK ("freeDays" >= 0),
        CONSTRAINT "CHK_storage_fee_config_source" CHECK ("source" IN ('SYSTEM_DEFAULT', 'SUPER_ADMIN')),
        CONSTRAINT "UQ_storage_fee_config_hub_effective" UNIQUE ("hubId", "effectiveFrom")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_storage_fee_config_hub_effective"
      ON "warehouse_storage_fee_config_version" ("hubId", "effectiveFrom" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_activation" (
        "id" SERIAL PRIMARY KEY,
        "hubId" integer NOT NULL,
        "activationDate" date NOT NULL,
        "transactionWatermark" integer NOT NULL,
        "openingOrderCount" integer NOT NULL,
        "openingQuantity" bigint NOT NULL,
        "openingWeightKg" numeric(30,12) NOT NULL,
        "activatedByUserId" integer NULL,
        "activatedAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "FK_storage_fee_activation_hub" FOREIGN KEY ("hubId") REFERENCES "hub"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_storage_fee_activation_user" FOREIGN KEY ("activatedByUserId") REFERENCES "user"("id") ON DELETE SET NULL,
        CONSTRAINT "UQ_storage_fee_activation_hub" UNIQUE ("hubId"),
        CONSTRAINT "CHK_storage_fee_activation_totals" CHECK ("openingOrderCount" >= 0 AND "openingQuantity" >= 0 AND "openingWeightKg" >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "warehouse_storage_fee_opening_lot" (
        "id" SERIAL PRIMARY KEY,
        "activationId" integer NOT NULL,
        "hubId" integer NOT NULL,
        "orderId" integer NOT NULL,
        "openingQuantity" bigint NOT NULL,
        "openingWeightKg" numeric(30,12) NOT NULL,
        "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "FK_storage_fee_opening_lot_activation" FOREIGN KEY ("activationId") REFERENCES "warehouse_storage_fee_activation"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_storage_fee_opening_lot_hub" FOREIGN KEY ("hubId") REFERENCES "hub"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_storage_fee_opening_lot_order" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_storage_fee_opening_lot_activation_order" UNIQUE ("activationId", "orderId"),
        CONSTRAINT "CHK_storage_fee_opening_lot_totals" CHECK ("openingQuantity" >= 0 AND "openingWeightKg" >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_storage_fee_opening_lot_hub_order"
      ON "warehouse_storage_fee_opening_lot" ("hubId", "orderId")
    `);

    // Legacy Hubs start with the approved defaults. The baseline date cannot create
    // retroactive fees because every report is bounded by its Hub activation date.
    await queryRunner.query(`
      INSERT INTO "warehouse_storage_fee_config_version"
        ("hubId", "feePerTonDay", "freeDays", "effectiveFrom", "source")
      SELECT h."id", 7000, 7, DATE '2000-01-01', 'SYSTEM_DEFAULT'
      FROM "hub" h
      WHERE h."deletedAt" IS NULL
      ON CONFLICT ("hubId", "effectiveFrom") DO NOTHING
    `);

    // The activation snapshot is the report's opening inventory. Mutating a
    // ledger event at or below its watermark would otherwise make storage-fee
    // reports disagree with the current inventory ledger. Post-activation
    // corrections must be recorded as new adjustment transactions.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION prevent_storage_fee_opening_ledger_mutation()
      RETURNS trigger AS $$
      DECLARE activation_watermark integer;
      BEGIN
        SELECT a."transactionWatermark"
          INTO activation_watermark
          FROM "warehouse_storage_fee_activation" a
         WHERE a."hubId" = OLD."hubId";

        IF TG_OP = 'DELETE' THEN
          IF activation_watermark IS NOT NULL AND OLD."id" <= activation_watermark THEN
            RAISE EXCEPTION 'Storage-fee opening ledger entries are immutable after Hub activation.'
              USING ERRCODE = '23514',
                    CONSTRAINT = 'CHK_storage_fee_opening_snapshot_immutable';
          END IF;
          RETURN OLD;
        END IF;

        IF activation_watermark IS NOT NULL
           AND OLD."id" <= activation_watermark
           AND (
             OLD."quantity" IS DISTINCT FROM NEW."quantity"
             OR OLD."weight" IS DISTINCT FROM NEW."weight"
             OR OLD."type" IS DISTINCT FROM NEW."type"
             OR OLD."hubId" IS DISTINCT FROM NEW."hubId"
             OR OLD."createdAt" IS DISTINCT FROM NEW."createdAt"
             OR OLD."deletedAt" IS DISTINCT FROM NEW."deletedAt"
           ) THEN
          RAISE EXCEPTION 'Storage-fee opening ledger entries are immutable after Hub activation.'
            USING ERRCODE = '23514',
                  CONSTRAINT = 'CHK_storage_fee_opening_snapshot_immutable';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_storage_fee_opening_snapshot_immutable"
      BEFORE UPDATE OR DELETE ON "order_inventory_transaction"
      FOR EACH ROW EXECUTE FUNCTION prevent_storage_fee_opening_ledger_mutation()
    `);

    // New orders with an originating Hub serialize with the activation lock.
    // Activation uses READ COMMITTED so its balance/watermark queries see orders
    // whose creation completed while activation was waiting for this Hub row.
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION serialize_order_creation_with_storage_fee_activation()
      RETURNS trigger AS $$
      DECLARE locked_hub_id integer;
      BEGIN
        FOR locked_hub_id IN
          SELECT DISTINCT candidate_hub_id
            FROM unnest(ARRAY[NEW."originHubId", NEW."currentHubId"]) AS hubs(candidate_hub_id)
           WHERE candidate_hub_id IS NOT NULL
           ORDER BY candidate_hub_id
        LOOP
          PERFORM h."id" FROM "hub" h
           WHERE h."id" = locked_hub_id
           FOR UPDATE;
        END LOOP;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await queryRunner.query(`
      CREATE TRIGGER "TRG_storage_fee_order_creation_hub_lock"
      BEFORE INSERT ON "order"
      FOR EACH ROW EXECUTE FUNCTION serialize_order_creation_with_storage_fee_activation()
    `);
  }

  public down(queryRunner: QueryRunner): Promise<void> {
    // Preserve configuration and opening-balance evidence. Rollback is an
    // application rollback; schema removal requires a separately reviewed plan.
    void queryRunner;
    return Promise.reject(
      new Error(
        'This additive migration is intentionally irreversible; roll back application code and preserve its audit data.',
      ),
    );
  }
}
