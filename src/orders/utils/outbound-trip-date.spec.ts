import { resolveOutboundTripDate } from './outbound-trip-date';

describe('resolveOutboundTripDate', () => {
  it('keeps the planned outbound date selected by the operator', () => {
    expect(resolveOutboundTripDate('2026-12-03')).toBe('2026-12-03');
  });

  it('falls back to the Vietnam current date when no planned date is supplied', () => {
    const resolved = resolveOutboundTripDate();
    expect(resolved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
