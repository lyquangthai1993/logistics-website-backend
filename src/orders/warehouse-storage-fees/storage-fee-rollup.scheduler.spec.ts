import { StorageFeeRollupScheduler } from './storage-fee-rollup.scheduler';

describe('StorageFeeRollupScheduler', () => {
  it('catches up through yesterday after the configured time', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) return [{ acquired: true }];
      if (sql.includes('SELECT "isEnabled"'))
        return [
          { isEnabled: true, cronTime: '00:05', lastReportDate: '2026-01-01' },
        ];
      if (sql.includes('AS yesterday'))
        return [
          { today: '2026-01-10', yesterday: '2026-01-09', time: '08:00' },
        ];
      if (sql.includes('FROM "warehouse_storage_fee_activation"'))
        return [{ hubId: 1 }, { hubId: 2 }];
      return [];
    });
    const runner = {
      connect: jest.fn(),
      release: jest.fn(),
      isReleased: false,
      query,
    };
    const rollup = { closeHubThrough: jest.fn() };
    const scheduler = new StorageFeeRollupScheduler(
      { createQueryRunner: () => runner } as any,
      rollup as any,
    );
    await scheduler.check();
    expect(rollup.closeHubThrough.mock.calls).toEqual([
      [1, '2026-01-09'],
      [2, '2026-01-09'],
    ]);
    expect(query.mock.calls.some(([sql]) => sql.includes("'SUCCESS'"))).toBe(
      true,
    );
    expect(runner.release).toHaveBeenCalled();
  });

  it('records failure and does not advance the completed day', async () => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('pg_try_advisory_lock')) return [{ acquired: true }];
      if (sql.includes('SELECT "isEnabled"'))
        return [{ isEnabled: true, cronTime: '00:05', lastReportDate: null }];
      if (sql.includes('AS yesterday'))
        return [
          { today: '2026-01-10', yesterday: '2026-01-09', time: '08:00' },
        ];
      if (sql.includes('FROM "warehouse_storage_fee_activation"'))
        return [{ hubId: 1 }];
      return [];
    });
    const runner = {
      connect: jest.fn(),
      release: jest.fn(),
      isReleased: false,
      query,
    };
    const scheduler = new StorageFeeRollupScheduler(
      { createQueryRunner: () => runner } as any,
      {
        closeHubThrough: jest.fn().mockRejectedValue(new Error('db error')),
      } as any,
    );
    await scheduler.check();
    expect(query.mock.calls.some(([sql]) => sql.includes("'FAILED'"))).toBe(
      true,
    );
    expect(query.mock.calls.some(([sql]) => sql.includes("'SUCCESS'"))).toBe(
      false,
    );
    expect(runner.release).toHaveBeenCalled();
  });
});
