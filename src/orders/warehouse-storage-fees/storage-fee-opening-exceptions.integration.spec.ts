import { config } from 'dotenv';
import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { WarehouseStorageFeesService } from './warehouse-storage-fees.service';
import { StorageFeeRollupService } from './storage-fee-rollup.service';
import { CreateStorageFeeOpeningExceptions1797000000001 } from '../../database/migrations/1797000000001-CreateStorageFeeOpeningExceptions';

const integration =
  process.env.STORAGE_FEE_DB_TEST === '1' ? describe : describe.skip;
integration('opening exceptions', () => {
  it('activates valid stock while reporting the invalid order without charging it', async () => {
    config({ path: '.env', quiet: true });
    if (
      !['localhost', '127.0.0.1'].includes(process.env.DATABASE_HOST ?? '') ||
      !/devcopy|test/i.test(process.env.DATABASE_NAME ?? '')
    )
      throw new Error('Expected local test database');
    const client = new Client({
      host: process.env.DATABASE_HOST,
      port: Number(process.env.DATABASE_PORT),
      user: process.env.DATABASE_USERNAME,
      password: process.env.DATABASE_PASSWORD,
      database: process.env.DATABASE_NAME,
    });
    await client.connect();
    try {
      await client.query('BEGIN');
      const relation = await client.query(
        `SELECT to_regclass('public.warehouse_storage_fee_opening_exception') AS name`,
      );
      if (!relation.rows[0].name) {
        await new CreateStorageFeeOpeningExceptions1797000000001().up({
          query: (sql: string) => client.query(sql),
        } as any);
      }
      const order = (
        await client.query(
          `SELECT o.id,o."orderCode" FROM "order" o JOIN order_inventory_transaction tx ON tx."orderId"=o.id WHERE tx."hubId"=1 AND o."deletedAt" IS NULL LIMIT 1`,
        )
      ).rows[0];
      const admin = (
        await client.query(
          `SELECT id FROM "user" WHERE "deletedAt" IS NULL LIMIT 1`,
        )
      ).rows[0];
      await client.query(
        `INSERT INTO order_inventory_transaction ("orderId","hubId",type,quantity,weight) VALUES ($1,1,'OUTBOUND',999999,999999)`,
        [order.id],
      );
      const nonfinite = (
        await client.query(
          `SELECT o.id,o."orderCode" FROM "order" o JOIN order_inventory_transaction tx ON tx."orderId"=o.id WHERE tx."hubId"=1 AND o."deletedAt" IS NULL AND o."orderCode" <> $1 LIMIT 1`,
          [order.orderCode],
        )
      ).rows[0];
      await client.query(
        `INSERT INTO order_inventory_transaction ("orderId","hubId",type,quantity,weight) VALUES ($1,1,'INBOUND',1,'Infinity'::float8)`,
        [nonfinite.id],
      );
      const manager = {
        query: async (sql: string, params?: unknown[]) =>
          (await client.query(sql, params)).rows,
      };
      const ds = {
        transaction: (fn: any) => fn(manager),
        query: manager.query,
      } as unknown as DataSource;
      const rollup = new StorageFeeRollupService(ds);
      const service = new WarehouseStorageFeesService(
        ds,
        rollup,
        { findOne: async () => ({ id: 1, code: 'HCM', name: 'HCM' }) } as any,
        { findOne: async () => ({ id: admin.id, role: { id: 1 } }) } as any,
        {} as any,
        {} as any,
      );
      const activation = await service.activateHub({ id: admin.id } as any, 1);
      expect(activation.openingOrderCount).toBeGreaterThan(0);
      expect(activation.exceptionCount).toBeGreaterThan(0);
      const exceptions = await client.query(
        `SELECT id FROM warehouse_storage_fee_opening_exception WHERE "activationId"=$1 AND "orderCode"=$2`,
        [activation.id, order.orderCode],
      );
      expect(exceptions.rowCount).toBeGreaterThan(0);
      const invalidWeight = await client.query(
        `SELECT "stockWeightKg"::text FROM warehouse_storage_fee_opening_exception WHERE "activationId"=$1 AND "orderCode"=$2`,
        [activation.id, nonfinite.orderCode],
      );
      expect(invalidWeight.rows[0].stockWeightKg).toBe('NaN');
      const reportedExample = await client.query(
        `SELECT "stockQuantity"::text, "stockWeightKg"::text FROM warehouse_storage_fee_opening_exception WHERE "activationId"=$1 AND "orderCode"='NTC2612-0081.A'`,
        [activation.id],
      );
      expect(reportedExample.rows[0]).toMatchObject({
        stockQuantity: '0',
        stockWeightKg: '-0.000500000000',
      });
      const initiallyValid = (
        await client.query(
          `SELECT l."orderId", o."orderCode" FROM warehouse_storage_fee_opening_lot l JOIN "order" o ON o.id=l."orderId" WHERE l."activationId"=$1 LIMIT 1`,
          [activation.id],
        )
      ).rows[0];
      await client.query(
        `INSERT INTO order_inventory_transaction ("orderId","hubId",type,quantity,weight) VALUES ($1,1,'INBOUND',1,'Infinity'::float8)`,
        [initiallyValid.orderId],
      );
      const report = await rollup.calculateReport(
        1,
        activation.activationDate,
        activation.activationDate,
        activation.activationDate,
      );
      expect(
        report.warnings.some(
          (warning) => warning.orderCode === order.orderCode,
        ),
      ).toBe(true);
      expect(
        report.warnings.some(
          (warning) => warning.orderCode === initiallyValid.orderCode,
        ),
      ).toBe(true);
      expect(
        report.rows
          .filter((row) => row.orderCode === order.orderCode)
          .every((row) => row.feeVnd === 0),
      ).toBe(true);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }, 30000);
});
