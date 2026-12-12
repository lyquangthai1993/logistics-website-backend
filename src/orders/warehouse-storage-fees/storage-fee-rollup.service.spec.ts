import {
  calculateWarehouseStorageFees,
  StorageFeeEventInput,
} from './storage-fee-calculator';
import { advanceCheckpoint, Checkpoint } from './storage-fee-rollup.service';
import { combineStorageFeeDays } from './storage-fee-rollup-combine';

describe('daily FIFO checkpoint', () => {
  it('should match direct calculation for every subperiod with multiple lots and rate changes', () => {
    const config = [
      {
        fromDate: '2026-01-01',
        toDate: '2026-01-02',
        feePerTonDay: '0.500000',
        freeDays: 0,
      },
      {
        fromDate: '2026-01-03',
        toDate: null,
        feePerTonDay: '5.250000',
        freeDays: 1,
      },
    ];
    const make = (
      id: number,
      day: number,
      type: 'INBOUND' | 'OUTBOUND',
      weight: string,
    ): StorageFeeEventInput => ({
      id,
      orderId: 1,
      orderCode: 'A',
      goodsDescription: null,
      type,
      quantity: '1',
      weightKg: weight,
      eventDate: `2026-01-0${day}`,
      createdAt: `2026-01-0${day}T01:00:00.${id}`,
      invoiceCode: `I${id}`,
      tripCode: null,
    });
    const events = [
      make(1, 1, 'INBOUND', '1000'),
      make(2, 2, 'INBOUND', '500'),
      make(3, 3, 'OUTBOUND', '1200'),
      make(4, 4, 'OUTBOUND', '300'),
    ];
    const dates = [
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
      '2026-01-04',
      '2026-01-05',
    ];
    let state: Checkpoint = { openings: [], warnings: [], lots: {} };
    const days = dates.map((day) => {
      const daily = calculateWarehouseStorageFees({
        activationDate: dates[0],
        processingStartDate: day,
        fromDate: day,
        toDate: day,
        openings: state.openings,
        priorWarnings: state.warnings,
        events,
        configs: config,
      });
      const advanced = advanceCheckpoint(state, daily);
      state = advanced.checkpoint;
      return advanced.result;
    });
    for (let start = 0; start < dates.length; start++) {
      for (let end = start; end < dates.length; end++) {
        const direct = calculateWarehouseStorageFees({
          activationDate: dates[0],
          fromDate: dates[start],
          toDate: dates[end],
          openings: [],
          events,
          configs: config,
        });
        const combined = combineStorageFeeDays(days.slice(start, end + 1));
        expect(combined.rows).toEqual(direct.rows);
        expect(combined.dailyCharges).toEqual(direct.dailyCharges);
        expect(combined.outboundAllocations).toEqual(
          direct.outboundAllocations.filter(
            (row) => row.outboundDate >= dates[start],
          ),
        );
      }
    }
  });

  it('should preserve original receipt and cumulative exports for partial dispatch', () => {
    const config = [
      {
        fromDate: '2026-01-01',
        toDate: null,
        feePerTonDay: '7000',
        freeDays: 0,
      },
    ];
    const events: StorageFeeEventInput[] = [
      {
        id: 1,
        orderId: 1,
        orderCode: 'A',
        goodsDescription: null,
        type: 'INBOUND',
        quantity: '10',
        weightKg: '1000',
        eventDate: '2026-01-01',
        createdAt: '2026-01-01T01:00:00',
        invoiceCode: 'IN',
        tripCode: null,
      },
      {
        id: 2,
        orderId: 1,
        orderCode: 'A',
        goodsDescription: null,
        type: 'OUTBOUND',
        quantity: '4',
        weightKg: '400',
        eventDate: '2026-01-02',
        createdAt: '2026-01-02T01:00:00',
        invoiceCode: 'OUT',
        tripCode: null,
      },
      {
        id: 3,
        orderId: 1,
        orderCode: 'A',
        goodsDescription: null,
        type: 'OUTBOUND',
        quantity: '1',
        weightKg: '100',
        eventDate: '2026-01-03',
        createdAt: '2026-01-03T01:00:00',
        invoiceCode: 'OUT2',
        tripCode: null,
      },
    ];
    let state: Checkpoint = { openings: [], warnings: [], lots: {} };
    let row;
    const results: ReturnType<typeof calculateWarehouseStorageFees>[] = [];
    for (const day of ['2026-01-01', '2026-01-02', '2026-01-03']) {
      const daily = calculateWarehouseStorageFees({
        activationDate: '2026-01-01',
        processingStartDate: day,
        fromDate: day,
        toDate: day,
        openings: state.openings,
        priorWarnings: state.warnings,
        events,
        configs: config,
      });
      const advanced = advanceCheckpoint(state, daily);
      state = advanced.checkpoint;
      row = advanced.result.rows[0];
      results.push(advanced.result);
    }
    const full = calculateWarehouseStorageFees({
      activationDate: '2026-01-01',
      fromDate: '2026-01-03',
      toDate: '2026-01-03',
      openings: [],
      events,
      configs: config,
    });
    expect(row).toEqual(full.rows[0]);
    const all = calculateWarehouseStorageFees({
      activationDate: '2026-01-01',
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      openings: [],
      events,
      configs: config,
    });
    const combined = combineStorageFeeDays(results);
    expect(combined.rows).toEqual(all.rows);
    expect(combined.dailyCharges).toEqual(all.dailyCharges);
    expect(combined.outboundAllocations).toEqual(all.outboundAllocations);
  });
});
