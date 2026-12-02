const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The date on a pending inbound trip is the planned pickup date. `updatedAt`
 * is only a persistence timestamp and must not replace that business date.
 */
export function formatInboundTripReceiveDate(
  status: string,
  pickupDate?: string | Date | null,
  updatedAt?: string | Date | null,
  createdAt?: string | Date | null,
  deletedAt?: string | Date | null,
  confirmedAt?: string | Date | null,
): string | undefined {
  const source =
    status === 'COMPLETED'
      ? confirmedAt || pickupDate || createdAt
      : status === 'DELETED'
        ? deletedAt || updatedAt || pickupDate || createdAt
        : pickupDate || updatedAt || createdAt;

  if (!source) return undefined;
  if (typeof source === 'string' && DATE_ONLY_PATTERN.test(source)) {
    return source;
  }

  const date = new Date(source);
  return Number.isNaN(date.getTime())
    ? undefined
    : date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
}
