export type StorageFeeConfigInput = {
  effectiveFrom: string;
  feePerTonDay: string;
  freeDays: number;
};

export type StorageFeeOpeningLotInput = {
  id: string;
  orderId: number;
  orderCode: string;
  goodsDescription: string | null;
  quantity: string;
  weightKg: string;
  receivedDate: string;
  receivedAt: string;
  invoiceCode: string | null;
  isOpening: boolean;
};

export type StorageFeeEventInput = {
  id: number;
  orderId: number;
  orderCode: string;
  goodsDescription: string | null;
  type: 'INBOUND' | 'OUTBOUND' | 'TRANSFER' | 'ADJUSTMENT';
  quantity: string;
  weightKg: string;
  eventDate: string;
  createdAt: string;
  invoiceCode: string | null;
  tripCode: string | null;
};

export type StorageFeeDailyCharge = {
  orderId: number;
  orderCode: string;
  lotKey: string;
  inboundDate: string;
  chargeDate: string;
  weightKg: string;
  feePerTonDay: string;
  freeDays: number;
  lotAgeDays: number;
  exactFeeVnd: string;
};

export type StorageFeeOutboundAllocation = {
  orderId: number;
  orderCode: string;
  lotKey: string;
  inboundDate: string;
  outboundTransactionId: number;
  outboundDate: string;
  outboundType: 'OUTBOUND' | 'TRANSFER' | 'ADJUSTMENT';
  invoiceCode: string | null;
  tripCode: string | null;
  allocatedWeightKg: string;
};

export type StorageFeeLotResult = {
  orderId: number;
  orderCode: string;
  goodsDescription: string | null;
  lotKey: string;
  inboundDate: string;
  inboundInvoiceCode: string | null;
  receivedWeightKg: string;
  exportedWeightKg: string;
  remainingWeightKg: string;
  receivedQuantity: string;
  storedDays: number;
  selectedStoredDays: number;
  billableDays: number;
  selectedBillableDays: number;
  rateSummary: string;
  freeDaysSummary: string;
  feeVnd: number;
  qualityStatus: 'OK' | 'NEEDS_RECONCILIATION';
  warning: string | null;
};

export type StorageFeeCalculation = {
  rows: StorageFeeLotResult[];
  dailyCharges: StorageFeeDailyCharge[];
  outboundAllocations: StorageFeeOutboundAllocation[];
  warnings: Array<{ orderId: number; orderCode: string; message: string }>;
  /** Remaining FIFO lots, suitable as openings for the next processing day. */
  nextOpenings: StorageFeeOpeningLotInput[];
};

const WEIGHT_SCALE = 1_000_000_000_000n;
const RATE_SCALE = 1_000_000n;
const MONEY_SCALE = WEIGHT_SCALE * RATE_SCALE;

function parseFixed(value: string, scale: bigint): bigint {
  const normalized = String(value).trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(normalized);
  if (!match) throw new Error(`Invalid decimal value: ${normalized}`);
  const negative = match[1] === '-';
  const digits = Number(scale.toString().length - 1);
  const fraction = (match[3] ?? '').padEnd(digits, '0').slice(0, digits);
  const result = BigInt(match[2]) * scale + BigInt(fraction || '0');
  return negative ? -result : result;
}

function formatFixed(value: bigint, scale: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const scaleDigits = scale.toString().length - 1;
  const whole = absolute / scale;
  const fraction = (absolute % scale)
    .toString()
    .padStart(scaleDigits, '0')
    .replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

function roundHalfUpVnd(moneyScaled: bigint): number {
  if (moneyScaled < 0n) throw new Error('Storage fee cannot be negative');
  const rounded = (moneyScaled + MONEY_SCALE / 2n) / MONEY_SCALE;
  const value = Number(rounded);
  if (!Number.isSafeInteger(value)) {
    throw new Error('Storage fee exceeds safe integer VND range');
  }
  return value;
}

function daysBetween(start: string, end: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  return Math.round(
    (Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / 86_400_000,
  );
}

function addDays(date: string, count: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + count))
    .toISOString()
    .slice(0, 10);
}

function dateRange(fromDate: string, toDate: string): string[] {
  const result: string[] = [];
  for (let date = fromDate; date <= toDate; date = addDays(date, 1)) {
    result.push(date);
  }
  return result;
}

type WorkingLot = StorageFeeOpeningLotInput & {
  remainingScaled: bigint;
  totalExportedScaled: bigint;
  storedDays: number;
  selectedStoredDays: number;
  selectedBillableDays: number;
  selectedFeeScaled: bigint;
  rates: Set<string>;
  freeDaysValues: Set<number>;
};

/**
 * Rebuild FIFO lots from the canonical transaction ledger. Weight uses 12 decimal
 * places and rate uses 6; the division by 1,000 is exact at the resulting 18-place
 * money scale. Only final row totals are rounded to integer VND (half-up).
 */
export function calculateWarehouseStorageFees(input: {
  activationDate: string;
  /** First day to process when openings represent a previously closed day. */
  processingStartDate?: string;
  /** Preserve reconciliation failures from the preceding checkpoint. */
  priorWarnings?: StorageFeeCalculation['warnings'];
  fromDate: string;
  toDate: string;
  openings: StorageFeeOpeningLotInput[];
  events: StorageFeeEventInput[];
  configs: StorageFeeConfigInput[];
}): StorageFeeCalculation {
  const processingStartDate = input.processingStartDate ?? input.activationDate;
  if (processingStartDate < input.activationDate) {
    throw new Error('Processing start cannot precede activation');
  }
  const configs = [...input.configs].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
  const configByDay = new Map<string, StorageFeeConfigInput>();
  let activeConfig: StorageFeeConfigInput | undefined;
  for (const date of dateRange(processingStartDate, input.toDate)) {
    while (configs.length > 0 && configs[0].effectiveFrom <= date) {
      activeConfig = configs.shift();
    }
    if (activeConfig) configByDay.set(date, activeConfig);
  }

  const orderCodes = new Set([
    ...input.openings.map((lot) => lot.orderCode.trim()),
    ...input.events.map((event) => event.orderCode.trim()),
  ]);
  const rows: StorageFeeLotResult[] = [];
  const dailyCharges: StorageFeeDailyCharge[] = [];
  const outboundAllocations: StorageFeeOutboundAllocation[] = [];
  const warnings: StorageFeeCalculation['warnings'] = [
    ...(input.priorWarnings ?? []),
  ];
  const nextOpenings: StorageFeeOpeningLotInput[] = [];

  for (const orderCode of orderCodes) {
    const openingRows = input.openings.filter(
      (lot) => lot.orderCode.trim() === orderCode,
    );
    const orderEvents = input.events
      .filter(
        (event) =>
          event.orderCode.trim() === orderCode &&
          event.eventDate >= processingStartDate &&
          event.eventDate <= input.toDate,
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
    const identity = openingRows[0] ?? orderEvents[0];
    if (!identity) continue;
    // Sibling orders with the same business code are consolidated onto one
    // canonical order after activation. Their opening lots must follow the
    // same identity as the moved ledger transactions.
    const orderId = orderEvents[0]?.orderId ?? identity.orderId;

    let invalidMessage: string | null =
      input.priorWarnings?.find(
        (warning) => warning.orderCode.trim() === orderCode,
      )?.message ?? null;
    const workingLots: WorkingLot[] = [];
    const addLot = (lot: StorageFeeOpeningLotInput) => {
      const weight = parseFixed(lot.weightKg, WEIGHT_SCALE);
      if (weight <= 0n) {
        invalidMessage ??= `Lô nhập ngày ${lot.receivedDate} thiếu khối lượng hợp lệ.`;
        return;
      }
      workingLots.push({
        ...lot,
        remainingScaled: weight,
        totalExportedScaled: 0n,
        storedDays: 0,
        selectedStoredDays: 0,
        selectedBillableDays: 0,
        selectedFeeScaled: 0n,
        rates: new Set<string>(),
        freeDaysValues: new Set<number>(),
      });
    };
    openingRows.forEach(addLot);

    const byDate = new Map<string, StorageFeeEventInput[]>();
    for (const event of orderEvents) {
      const bucket = byDate.get(event.eventDate) ?? [];
      bucket.push(event);
      byDate.set(event.eventDate, bucket);
    }

    const chargePresentLots = (date: string, chargedKeys: Set<string>) => {
      if (!workingLots.some((lot) => lot.remainingScaled > 0n)) return;
      const config = configByDay.get(date);
      if (!config) {
        invalidMessage ??= `Chưa có đơn giá hiệu lực ngày ${date}.`;
        return;
      }
      const rateScaled = parseFixed(config.feePerTonDay, RATE_SCALE);
      if (rateScaled < 0n || config.freeDays < 0) {
        invalidMessage ??= `Cấu hình phí ngày ${date} không hợp lệ.`;
        return;
      }
      for (const lot of workingLots) {
        if (lot.remainingScaled <= 0n || chargedKeys.has(lot.id)) continue;
        chargedKeys.add(lot.id);
        lot.storedDays += 1;
        const inSelectedPeriod = date >= input.fromDate && date <= input.toDate;
        if (inSelectedPeriod) lot.selectedStoredDays += 1;
        const ageDays = daysBetween(lot.receivedDate, date) + 1;
        lot.freeDaysValues.add(config.freeDays);
        if (ageDays <= config.freeDays) continue;
        if (inSelectedPeriod) lot.selectedBillableDays += 1;
        lot.rates.add(config.feePerTonDay);
        const exactFeeScaled = (lot.remainingScaled * rateScaled) / 1_000n;
        if (inSelectedPeriod) {
          lot.selectedFeeScaled += exactFeeScaled;
          dailyCharges.push({
            orderId,
            orderCode: identity.orderCode,
            lotKey: lot.id,
            inboundDate: lot.receivedDate,
            chargeDate: date,
            weightKg: formatFixed(lot.remainingScaled, WEIGHT_SCALE),
            feePerTonDay: config.feePerTonDay,
            freeDays: config.freeDays,
            lotAgeDays: ageDays,
            exactFeeVnd: formatFixed(exactFeeScaled, MONEY_SCALE),
          });
        }
      }
    };

    const consumeFifo = (event: StorageFeeEventInput, weightScaled: bigint) => {
      let left = weightScaled;
      const orderedLots = [...workingLots].sort(
        (a, b) =>
          a.receivedDate.localeCompare(b.receivedDate) ||
          a.receivedAt.localeCompare(b.receivedAt) ||
          a.id.localeCompare(b.id),
      );
      for (const lot of orderedLots) {
        if (left <= 0n) break;
        if (lot.remainingScaled <= 0n) continue;
        const allocated =
          lot.remainingScaled < left ? lot.remainingScaled : left;
        lot.remainingScaled -= allocated;
        lot.totalExportedScaled += allocated;
        left -= allocated;
        outboundAllocations.push({
          orderId,
          orderCode: event.orderCode,
          lotKey: lot.id,
          inboundDate: lot.receivedDate,
          outboundTransactionId: event.id,
          outboundDate: event.eventDate,
          outboundType: event.type as 'OUTBOUND' | 'TRANSFER' | 'ADJUSTMENT',
          invoiceCode: event.invoiceCode,
          tripCode: event.tripCode,
          allocatedWeightKg: formatFixed(allocated, WEIGHT_SCALE),
        });
      }
      if (left > 0n) {
        invalidMessage ??= `Giao dịch ${event.invoiceCode ?? event.id} xuất vượt tồn ${formatFixed(left, WEIGHT_SCALE)} kg.`;
      }
    };

    const allDays = dateRange(processingStartDate, input.toDate);
    for (const date of allDays) {
      const events = byDate.get(date) ?? [];
      const chargedKeys = new Set<string>();
      for (const event of events) {
        let weightScaled: bigint;
        try {
          weightScaled = parseFixed(event.weightKg, WEIGHT_SCALE);
        } catch {
          invalidMessage ??= `Giao dịch ${event.invoiceCode ?? event.id} thiếu khối lượng hợp lệ.`;
          continue;
        }
        if (
          event.type === 'INBOUND' ||
          (event.type === 'ADJUSTMENT' && weightScaled > 0n)
        ) {
          if (weightScaled <= 0n) {
            invalidMessage ??= `Giao dịch nhập ${event.invoiceCode ?? event.id} thiếu khối lượng hợp lệ.`;
            continue;
          }
          addLot({
            id: `tx-${event.id}`,
            orderId,
            orderCode: event.orderCode,
            goodsDescription: event.goodsDescription,
            quantity: event.quantity,
            weightKg: event.weightKg,
            receivedDate: event.eventDate,
            receivedAt: event.createdAt,
            invoiceCode: event.invoiceCode,
            isOpening: false,
          });
          continue;
        }
        if (event.type === 'ADJUSTMENT' && weightScaled === 0n) {
          // Quantity-only administrative corrections do not change the
          // weight-based storage balance and must not invalidate its fees.
          continue;
        }
        if (
          event.type === 'OUTBOUND' ||
          event.type === 'TRANSFER' ||
          event.type === 'ADJUSTMENT'
        ) {
          chargePresentLots(date, chargedKeys);
          const outboundWeightScaled =
            weightScaled < 0n ? -weightScaled : weightScaled;
          if (outboundWeightScaled === 0n) {
            if (event.quantity !== '0') {
              invalidMessage ??= `Giao dịch xuất ${event.invoiceCode ?? event.id} thiếu khối lượng hợp lệ.`;
            }
            continue;
          }
          consumeFifo(event, outboundWeightScaled);
        }
      }
      chargePresentLots(date, chargedKeys);
    }

    for (const lot of workingLots) {
      if (lot.remainingScaled > 0n) {
        nextOpenings.push({
          id: lot.id,
          orderId,
          orderCode: lot.orderCode,
          goodsDescription: lot.goodsDescription,
          quantity: lot.quantity,
          weightKg: formatFixed(lot.remainingScaled, WEIGHT_SCALE),
          receivedDate: lot.receivedDate,
          receivedAt: lot.receivedAt,
          invoiceCode: lot.invoiceCode,
          isOpening: lot.isOpening,
        });
      }
    }
    const selectedLots = workingLots.filter(
      (lot) =>
        lot.selectedStoredDays > 0 ||
        (lot.remainingScaled > 0n && lot.receivedDate <= input.toDate),
    );
    if (
      invalidMessage &&
      !warnings.some((warning) => warning.orderCode.trim() === orderCode)
    ) {
      warnings.push({
        orderId,
        orderCode: identity.orderCode,
        message: invalidMessage,
      });
    }
    for (const lot of selectedLots) {
      const totalFee = invalidMessage
        ? 0
        : roundHalfUpVnd(lot.selectedFeeScaled);
      rows.push({
        orderId,
        orderCode: identity.orderCode,
        goodsDescription: identity.goodsDescription,
        lotKey: lot.id,
        inboundDate: lot.receivedDate,
        inboundInvoiceCode: lot.invoiceCode,
        receivedWeightKg: formatFixed(
          parseFixed(lot.weightKg, WEIGHT_SCALE),
          WEIGHT_SCALE,
        ),
        exportedWeightKg: formatFixed(lot.totalExportedScaled, WEIGHT_SCALE),
        remainingWeightKg: formatFixed(lot.remainingScaled, WEIGHT_SCALE),
        receivedQuantity: lot.quantity,
        storedDays: lot.storedDays,
        selectedStoredDays: lot.selectedStoredDays,
        billableDays: lot.selectedBillableDays,
        selectedBillableDays: lot.selectedBillableDays,
        rateSummary: [...lot.rates].sort().join(', '),
        freeDaysSummary: [...lot.freeDaysValues]
          .sort((a, b) => a - b)
          .join(', '),
        feeVnd: totalFee,
        qualityStatus: invalidMessage ? 'NEEDS_RECONCILIATION' : 'OK',
        warning: invalidMessage,
      });
    }
  }

  const invalidOrderCodes = new Set(
    warnings.map((warning) => warning.orderCode.trim()),
  );
  return {
    rows,
    dailyCharges: dailyCharges.filter(
      (row) => !invalidOrderCodes.has(row.orderCode.trim()),
    ),
    outboundAllocations,
    warnings,
    nextOpenings,
  };
}

export const storageFeeDecimal = {
  formatWeight: (value: bigint) => formatFixed(value, WEIGHT_SCALE),
  parseWeight: (value: string) => parseFixed(value, WEIGHT_SCALE),
  parseMoney: (value: string) => parseFixed(value, MONEY_SCALE),
  roundMoney: (value: bigint) => roundHalfUpVnd(value),
};
