import {
  calculateWarehouseStorageFees,
  type StorageFeeEventInput,
  type StorageFeeConfigInput,
  type StorageFeeOpeningLotInput,
} from './storage-fee-calculator';

const activationDate = '2026-01-01';
const defaultConfig: StorageFeeConfigInput = {
  fromDate: activationDate,
  toDate: null,
  feePerTonDay: '7000',
  freeDays: 7,
};

function opening(
  weightKg: string,
  receivedDate = activationDate,
): StorageFeeOpeningLotInput {
  return {
    id: `opening-${receivedDate}-${weightKg}`,
    orderId: 1,
    orderCode: 'TEST-1',
    goodsDescription: null,
    quantity: '1',
    weightKg,
    receivedDate,
    receivedAt: `${receivedDate}T00:00:00.000Z`,
    invoiceCode: null,
    isOpening: true,
  };
}

function event(
  id: number,
  type: StorageFeeEventInput['type'],
  date: string,
  weightKg: string,
  options: Partial<StorageFeeEventInput> = {},
): StorageFeeEventInput {
  return {
    id,
    orderId: 1,
    orderCode: 'TEST-1',
    goodsDescription: null,
    type,
    quantity: '1',
    weightKg,
    eventDate: date,
    createdAt: `${date}T08:00:00.${String(id).padStart(3, '0')}Z`,
    invoiceCode: `INV-${id}`,
    tripCode: null,
    ...options,
  };
}

function calculate(args: {
  activationDate?: string;
  fromDate: string;
  toDate: string;
  openings?: StorageFeeOpeningLotInput[];
  events?: StorageFeeEventInput[];
  configs?: (typeof defaultConfig)[];
}) {
  return calculateWarehouseStorageFees({
    activationDate: args.activationDate ?? activationDate,
    fromDate: args.fromDate,
    toDate: args.toDate,
    openings: args.openings ?? [],
    events: args.events ?? [],
    configs: args.configs ?? [defaultConfig],
  });
}

describe('calculateWarehouseStorageFees', () => {
  it('should retain reconciliation warnings across days without activity', () => {
    const warning = {
      orderId: 1,
      orderCode: 'TEST-1',
      message: 'Cần đối soát',
    };
    const result = calculateWarehouseStorageFees({
      activationDate,
      processingStartDate: '2026-01-09',
      fromDate: '2026-01-09',
      toDate: '2026-01-09',
      openings: [],
      events: [],
      configs: [defaultConfig],
      priorWarnings: [warning],
    });
    expect(result.warnings).toEqual([warning]);
  });

  it('should continue FIFO from the previous day with original lot identity', () => {
    const events = [
      event(1, 'INBOUND', '2026-01-08', '500'),
      event(2, 'OUTBOUND', '2026-01-09', '1200'),
    ];
    const full = calculate({
      fromDate: '2026-01-09',
      toDate: '2026-01-09',
      openings: [opening('1000')],
      events,
    });
    const first = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [opening('1000')],
      events,
    });
    const second = calculateWarehouseStorageFees({
      activationDate,
      processingStartDate: '2026-01-09',
      fromDate: '2026-01-09',
      toDate: '2026-01-09',
      openings: first.nextOpenings,
      events,
      configs: [defaultConfig],
      priorWarnings: first.warnings,
    });
    expect(second.dailyCharges).toEqual(full.dailyCharges);
    expect(second.outboundAllocations).toEqual(full.outboundAllocations);
    expect(second.nextOpenings).toEqual(full.nextOpenings);
  });

  it('should process a checkpoint from its next day while preserving lot age', () => {
    const result = calculateWarehouseStorageFees({
      activationDate,
      processingStartDate: '2026-01-08',
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [opening('1000')],
      events: [],
      configs: [defaultConfig],
    });
    expect(result.rows[0].selectedStoredDays).toBe(1);
    expect(result.rows[0].feeVnd).toBe(7000);
    expect(result.dailyCharges[0].lotAgeDays).toBe(8);
  });

  it('should FEE-001: keeps a one-ton lot free for its first seven days', () => {
    const result = calculate({
      fromDate: activationDate,
      toDate: '2026-01-07',
      openings: [opening('1000')],
    });
    expect(result.rows[0].feeVnd).toBe(0);
    expect(result.rows[0].billableDays).toBe(0);
  });

  it('should FEE-002: charges 7,000 VND on day eight for one ton', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [opening('1000')],
    });
    expect(result.rows[0].feeVnd).toBe(7000);
    expect(result.rows[0].billableDays).toBe(1);
  });

  it('should FEE-003: includes the full outbound day through day ten', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-10',
      openings: [opening('1000')],
      events: [event(1, 'OUTBOUND', '2026-01-10', '1000')],
    });
    expect(result.rows[0].feeVnd).toBe(21000);
    expect(result.rows[0].remainingWeightKg).toBe('0');
  });

  it('should FEE-004: charges 3,500 VND for half a ton on one fee day', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [opening('500')],
    });
    expect(result.rows[0].feeVnd).toBe(3500);
  });

  it('should FEE-005: accumulates decimal fractions before half-up VND rounding', () => {
    const result = calculate({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      openings: [opening('0.1')],
      configs: [{ ...defaultConfig, freeDays: 0 }],
    });
    expect(result.rows[0].feeVnd).toBe(2);
    expect(result.dailyCharges.map((line) => line.exactFeeVnd)).toEqual([
      '0.7',
      '0.7',
      '0.7',
    ]);
  });

  it('should FEE-006: charges the full pre-outbound amount that day and the remainder next day', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-09',
      openings: [opening('1000')],
      events: [event(1, 'OUTBOUND', '2026-01-08', '500')],
    });
    expect(result.rows[0].feeVnd).toBe(10500);
    expect(result.rows[0].remainingWeightKg).toBe('500');
  });

  it('should FEE-007: gives each inbound lot its own free-day window', () => {
    const result = calculate({
      fromDate: '2026-01-01',
      toDate: '2026-01-10',
      openings: [opening('1000', '2026-01-01')],
      events: [event(1, 'INBOUND', '2026-01-03', '1000')],
    });
    const byDate = new Map(result.rows.map((row) => [row.inboundDate, row]));
    expect(byDate.get('2026-01-01')?.feeVnd).toBe(21000);
    expect(byDate.get('2026-01-03')?.feeVnd).toBe(7000);
  });

  it('should FEE-008: allocates partial outbound weight FIFO without negative stock', () => {
    const result = calculate({
      fromDate: '2026-01-09',
      toDate: '2026-01-09',
      openings: [
        opening('500', '2026-01-01'),
        { ...opening('500', '2026-01-02'), id: 'opening-2' },
      ],
      events: [event(1, 'OUTBOUND', '2026-01-09', '750')],
    });
    expect(
      result.outboundAllocations.map((row) => row.allocatedWeightKg),
    ).toEqual(['500', '250']);
    expect(result.rows.map((row) => row.remainingWeightKg)).toEqual([
      '0',
      '250',
    ]);
    expect(result.warnings).toHaveLength(0);
  });

  it('should FEE-009: finishes the old lot before consuming the newer lot', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-09',
      openings: [opening('1000', '2026-01-01')],
      events: [
        event(1, 'INBOUND', '2026-01-02', '1000'),
        event(2, 'OUTBOUND', '2026-01-09', '1000'),
      ],
    });
    expect(result.outboundAllocations).toHaveLength(1);
    expect(result.outboundAllocations[0].lotKey).toBe(
      'opening-2026-01-01-1000',
    );
    expect(result.rows.reduce((total, row) => total + row.feeVnd, 0)).toBe(
      21000,
    );
  });

  it('should FEE-010: processes multiple same-day outs as one fee day per lot', () => {
    const result = calculate({
      fromDate: activationDate,
      toDate: activationDate,
      events: [
        event(1, 'INBOUND', activationDate, '1000'),
        event(2, 'OUTBOUND', activationDate, '200'),
        event(3, 'OUTBOUND', activationDate, '200'),
      ],
      configs: [{ ...defaultConfig, freeDays: 0 }],
    });
    expect(result.rows[0].feeVnd).toBe(7000);
    expect(result.rows[0].remainingWeightKg).toBe('600');
  });

  it('should CFG-003: keeps the earlier day at the old rate and starts the new rate on D', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-09',
      openings: [opening('1000')],
      configs: [
        { ...defaultConfig, toDate: '2026-01-08' },
        {
          fromDate: '2026-01-09',
          toDate: null,
          feePerTonDay: '14000',
          freeDays: 7,
        },
      ],
    });
    expect(result.rows[0].feeVnd).toBe(21000);
    expect(result.dailyCharges.map((line) => line.feePerTonDay)).toEqual([
      '7000',
      '14000',
    ]);
  });

  it('should CFG-004: applies a higher free-day allowance from D forward only', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-09',
      openings: [opening('1000')],
      configs: [
        { ...defaultConfig, toDate: '2026-01-08' },
        {
          fromDate: '2026-01-09',
          toDate: null,
          feePerTonDay: '7000',
          freeDays: 10,
        },
      ],
    });
    expect(result.rows[0].feeVnd).toBe(7000);
    expect(result.dailyCharges.map((line) => line.chargeDate)).toEqual([
      '2026-01-08',
    ]);
  });

  it('should apply a finite price interval only to days inside that interval', () => {
    const result = calculate({
      activationDate: '2026-01-02',
      fromDate: '2026-01-02',
      toDate: '2026-01-02',
      openings: [opening('1000', '2026-01-02')],
      configs: [
        {
          fromDate: '2026-01-02',
          toDate: '2026-01-02',
          feePerTonDay: '7000',
          freeDays: 0,
        },
      ],
    });

    expect(result.dailyCharges.map((line) => line.chargeDate)).toEqual([
      '2026-01-02',
    ]);
    expect(result.rows[0].feeVnd).toBe(7000);
    expect(result.rows[0].qualityStatus).toBe('OK');
    expect(result.warnings).toEqual([]);
  });

  it('should treat a null interval end as unlimited', () => {
    const result = calculate({
      fromDate: '2026-01-01',
      toDate: '2026-01-03',
      openings: [opening('1000')],
      configs: [
        {
          fromDate: '2026-01-01',
          toDate: '2026-01-01',
          feePerTonDay: '7000',
          freeDays: 0,
        },
        {
          fromDate: '2026-01-02',
          toDate: null,
          feePerTonDay: '7000',
          freeDays: 0,
        },
      ],
    });

    expect(result.dailyCharges.map((line) => line.chargeDate)).toEqual([
      '2026-01-01',
      '2026-01-02',
      '2026-01-03',
    ]);
    expect(result.rows[0].feeVnd).toBe(21000);
    expect(result.warnings).toEqual([]);
  });

  it('should RPT-007: excludes anomalous orders from fees and states why', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-09',
      openings: [opening('1000')],
      events: [event(1, 'OUTBOUND', '2026-01-09', '1500')],
    });
    expect(result.rows[0].qualityStatus).toBe('NEEDS_RECONCILIATION');
    expect(result.rows[0].feeVnd).toBe(0);
    expect(result.dailyCharges).toHaveLength(0);
    expect(result.warnings[0].message).toContain('vượt tồn');
  });

  it('should keep opening lots from sibling orders linked after ledger consolidation', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [
        opening('1000'),
        { ...opening('1000'), id: 'opening-sibling', orderId: 2 },
      ],
      events: [event(1, 'OUTBOUND', '2026-01-08', '2000', { orderId: 1 })],
    });

    expect(result.warnings).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.exportedWeightKg)).toEqual([
      '1000',
      '1000',
    ]);
    expect(result.rows.map((row) => row.remainingWeightKg)).toEqual(['0', '0']);
  });

  it('should ignore quantity-only adjustments for weight-based storage fees', () => {
    const result = calculate({
      fromDate: '2026-01-08',
      toDate: '2026-01-08',
      openings: [opening('1000')],
      events: [event(1, 'ADJUSTMENT', '2026-01-08', '0', { quantity: '2' })],
    });

    expect(result.warnings).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      feeVnd: 7000,
      remainingWeightKg: '1000',
      qualityStatus: 'OK',
    });
  });
});
