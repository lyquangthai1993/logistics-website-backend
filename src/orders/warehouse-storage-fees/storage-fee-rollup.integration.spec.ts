import { Client } from 'pg';
import { DataSource } from 'typeorm';
import { config } from 'dotenv';
import { StorageFeeRollupService } from './storage-fee-rollup.service';
import {
  calculateWarehouseStorageFees,
  StorageFeeEventInput,
} from './storage-fee-calculator';

const integration =
  process.env.STORAGE_FEE_DB_TEST === '1' ? describe : describe.skip;
integration('storage fee rollup against local database', () => {
  it('should catch up, run idempotently and rebuild after a historical edit', async () => {
    config({ path: '.env', quiet: true });
    if (
      !['localhost', '127.0.0.1', '::1'].includes(
        process.env.DATABASE_HOST ?? '',
      ) ||
      !/devcopy|test/i.test(process.env.DATABASE_NAME ?? '')
    )
      throw new Error('Expected a local test database');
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
      const a = await client.query(
        `SELECT a."hubId",a."activationDate"::text AS day, a."transactionWatermark",o.id AS "orderId",o."orderCode",o."goodsDescription" FROM warehouse_storage_fee_activation a JOIN order_inventory_transaction tx ON tx."hubId"=a."hubId" JOIN "order" o ON o.id=tx."orderId" WHERE a."hubId"=2 LIMIT 1`,
      );
      expect(a.rowCount).toBe(1);
      const h = a.rows[0];
      const date = (offset: number) => {
        const d = new Date(`${h.day}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + offset);
        return d.toISOString().slice(0, 10);
      };
      await client.query(
        `DELETE FROM warehouse_storage_fee_daily_rollup WHERE "hubId"=$1`,
        [h.hubId],
      );
      await client.query(
        `UPDATE warehouse_storage_fee_config_version SET "freeDays"=0, "feePerTonDay"=7000 WHERE id=(SELECT id FROM warehouse_storage_fee_config_version WHERE "hubId"=$1 AND "fromDate"<=$2::date AND ("toDate" IS NULL OR "toDate">=$2::date) ORDER BY "fromDate" DESC LIMIT 1)`,
        [h.hubId, h.day],
      );
      const inputs = [
        { day: date(0), type: 'INBOUND', weight: 1000, qty: 10 },
        { day: date(1), type: 'INBOUND', weight: 500, qty: 5 },
        { day: date(2), type: 'OUTBOUND', weight: 300, qty: 3 },
      ];
      const ids: number[] = [];
      for (const input of inputs) {
        const saved = await client.query(
          `INSERT INTO order_inventory_transaction ("orderId","hubId",type,quantity,weight,"createdAt") VALUES ($1,$2,$3,$4,$5,$6::timestamp) RETURNING id`,
          [
            h.orderId,
            h.hubId,
            input.type,
            input.qty,
            input.weight,
            `${input.day} 01:00:00`,
          ],
        );
        ids.push(Number(saved.rows[0].id));
      }
      const manager = {
        query: async (sql: string, params?: unknown[]) =>
          (await client.query(sql, params)).rows,
      };
      const service = new StorageFeeRollupService({
        transaction: (fn: any) => fn(manager),
      } as unknown as DataSource);
      expect(await service.closeHubThrough(h.hubId, date(2))).toBe(3);
      expect(await service.closeHubThrough(h.hubId, date(2))).toBe(0);
      await client.query(
        `UPDATE order_inventory_transaction SET weight=200 WHERE id=$1`,
        [ids[0]],
      );
      expect(await service.closeHubThrough(h.hubId, date(2))).toBe(3);
      const report = await service.calculateReport(
        h.hubId,
        date(0),
        date(2),
        date(3),
      );
      const eventRows = (await manager.query(
        `SELECT tx.id,tx."orderId",o."orderCode",o."goodsDescription",tx.type,tx.quantity::text AS quantity,tx.weight::numeric(30,12)::text AS "weightKg",to_char(((tx."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh'),'YYYY-MM-DD') AS "eventDate",to_char(tx."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.US') AS "createdAt",tx."invoiceCode",tx."tripCode" FROM order_inventory_transaction tx JOIN "order" o ON o.id=tx."orderId" WHERE tx."hubId"=$1 AND tx.id>$2 AND tx."deletedAt" IS NULL ORDER BY tx."createdAt",tx.id`,
        [h.hubId, h.transactionWatermark],
      )) as StorageFeeEventInput[];
      const configs = await manager.query(
        `SELECT "fromDate"::text,"toDate"::text,"feePerTonDay"::text,"freeDays" FROM warehouse_storage_fee_config_version WHERE "hubId"=$1 ORDER BY "fromDate",id`,
        [h.hubId],
      );
      const direct = calculateWarehouseStorageFees({
        activationDate: h.day,
        fromDate: date(0),
        toDate: date(2),
        openings: [],
        events: eventRows,
        configs,
      });
      expect(report.rows).toEqual(direct.rows);
      expect(report.dailyCharges).toEqual(direct.dailyCharges);
      expect(report.outboundAllocations).toEqual(direct.outboundAllocations);
      expect(report.warnings).toEqual(direct.warnings);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }, 30000);
});
