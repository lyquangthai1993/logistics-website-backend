const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function resolveOutboundTripDate(dispatchDate?: string | null): string {
  if (dispatchDate && DATE_ONLY_PATTERN.test(dispatchDate)) {
    return dispatchDate;
  }

  return new Date().toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
  });
}
