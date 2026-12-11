import {
  storageFeeDecimal,
  StorageFeeCalculation,
  StorageFeeLotResult,
} from './storage-fee-calculator';

/** Combine closed daily results, rounding the exact sum only once per lot. */
export function combineStorageFeeDays(
  days: StorageFeeCalculation[],
): StorageFeeCalculation {
  const rows = new Map<string, StorageFeeLotResult>();
  const exact = new Map<string, bigint>();
  const dailyCharges = days.flatMap((day) => day.dailyCharges);
  const outboundAllocations = days.flatMap((day) => day.outboundAllocations);
  const warnings = days[days.length - 1]?.warnings ?? [];
  for (const day of days) {
    for (const row of day.rows) {
      const previous = rows.get(row.lotKey);
      rows.set(row.lotKey, {
        ...row,
        selectedStoredDays:
          (previous?.selectedStoredDays ?? 0) + row.selectedStoredDays,
        selectedBillableDays:
          (previous?.selectedBillableDays ?? 0) + row.selectedBillableDays,
        billableDays:
          (previous?.selectedBillableDays ?? 0) + row.selectedBillableDays,
      });
    }
    for (const charge of day.dailyCharges) {
      exact.set(
        charge.lotKey,
        (exact.get(charge.lotKey) ?? 0n) +
          storageFeeDecimal.parseMoney(charge.exactFeeVnd),
      );
    }
  }
  const invalid = new Map(
    warnings.map((warning) => [warning.orderCode.trim(), warning.message]),
  );
  return {
    rows: [...rows.values()].map((row) => {
      const warning = invalid.get(row.orderCode.trim());
      return {
        ...row,
        feeVnd: warning
          ? 0
          : storageFeeDecimal.roundMoney(exact.get(row.lotKey) ?? 0n),
        qualityStatus: warning ? 'NEEDS_RECONCILIATION' : 'OK',
        warning: warning ?? null,
      };
    }),
    dailyCharges: dailyCharges.filter(
      (charge) => !invalid.has(charge.orderCode.trim()),
    ),
    outboundAllocations,
    warnings,
    nextOpenings: days[days.length - 1]?.nextOpenings ?? [],
  };
}
