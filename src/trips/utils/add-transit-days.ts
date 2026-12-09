const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Add calendar days to a date-only value without host-timezone conversion. */
export function addTransitDays(
  departureDate: string,
  transitDays: number,
): string | null {
  const match = DATE_ONLY_PATTERN.exec(departureDate);
  if (!match || !Number.isInteger(transitDays) || transitDays < 1) {
    return null;
  }

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  date.setUTCDate(date.getUTCDate() + transitDays);
  return date.toISOString().slice(0, 10);
}
