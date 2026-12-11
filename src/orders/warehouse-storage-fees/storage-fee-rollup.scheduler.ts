import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { StorageFeeRollupService } from './storage-fee-rollup.service';

const JOB_KEY = 'WAREHOUSE_STORAGE_FEE_DAILY_ROLLUP';

@Injectable()
export class StorageFeeRollupScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(StorageFeeRollupScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly rollup: StorageFeeRollupService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.check(), 60_000);
    this.timer.unref();
    void this.check();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async check(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const runner = this.dataSource.createQueryRunner();
    let locked = false;
    try {
      await runner.connect();
      const [lock] = await runner.query(
        `SELECT pg_try_advisory_lock(hashtext($1)) AS acquired`,
        [JOB_KEY],
      );
      locked = Boolean(lock.acquired);
      if (!locked) return;
      await runner.query(
        `INSERT INTO "cron_job_config" ("jobKey","name","description","isEnabled","cronTime","cronExpression","cutoffHour","notifySuperAdmins")
        VALUES ($1,'Tích lũy phí lưu kho hằng ngày','Đóng phí FIFO cho các Hub đã bật, chạy bù ngày còn thiếu',true,'00:05','5 0 * * *',0,false)
        ON CONFLICT ("jobKey") DO NOTHING`,
        [JOB_KEY],
      );
      const [cfg] = await runner.query(
        `SELECT "isEnabled", "cronTime", "lastReportDate" FROM "cron_job_config" WHERE "jobKey"=$1 AND "deletedAt" IS NULL`,
        [JOB_KEY],
      );
      if (!cfg?.isEnabled) return;
      const [clock] =
        await runner.query(`SELECT to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD') AS today,
        to_char((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1,'YYYY-MM-DD') AS yesterday,
        to_char(now() AT TIME ZONE 'Asia/Ho_Chi_Minh','HH24:MI') AS time`);
      if (clock.time < cfg.cronTime || cfg.lastReportDate === clock.yesterday)
        return;
      await runner.query(
        `UPDATE "cron_job_config" SET "lastRunAt"=now(),"lastRunStatus"='RUNNING',"updatedAt"=now() WHERE "jobKey"=$1`,
        [JOB_KEY],
      );
      const hubs = await runner.query(
        `SELECT "hubId" FROM "warehouse_storage_fee_activation" ORDER BY "hubId"`,
      );
      for (const hub of hubs)
        await this.rollup.closeHubThrough(Number(hub.hubId), clock.yesterday);
      await runner.query(
        `UPDATE "cron_job_config" SET "lastRunAt"=now(),"lastRunStatus"='SUCCESS',"lastReportDate"=$2,"updatedAt"=now() WHERE "jobKey"=$1`,
        [JOB_KEY, clock.yesterday],
      );
      this.logger.log(
        `Storage fee rollup closed through ${clock.yesterday} for ${hubs.length} Hubs`,
      );
    } catch (error) {
      this.logger.error(
        `Storage fee rollup failed: ${(error as Error).message}`,
      );
      if (locked) {
        try {
          await runner.query(
            `UPDATE "cron_job_config" SET "lastRunAt"=now(),"lastRunStatus"='FAILED',"updatedAt"=now() WHERE "jobKey"=$1`,
            [JOB_KEY],
          );
        } catch {
          /* retry on next tick */
        }
      }
    } finally {
      try {
        if (locked)
          await runner.query(`SELECT pg_advisory_unlock(hashtext($1))`, [
            JOB_KEY,
          ]);
      } finally {
        if (!runner.isReleased) await runner.release();
        this.running = false;
      }
    }
  }
}
