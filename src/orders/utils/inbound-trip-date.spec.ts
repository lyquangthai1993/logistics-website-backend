import { formatInboundTripReceiveDate } from './inbound-trip-date';

describe('formatInboundTripReceiveDate', () => {
  it('should keep the planned date for a pending draft after it is saved', () => {
    expect(
      formatInboundTripReceiveDate(
        'PENDING',
        '2026-12-03',
        '2026-12-02T10:00:00.000Z',
        '2026-12-02T09:00:00.000Z',
      ),
    ).toBe('2026-12-03');
  });

  it('should use the completion timestamp for a completed inbound trip', () => {
    expect(
      formatInboundTripReceiveDate(
        'COMPLETED',
        '2026-12-03',
        '2026-12-03T11:00:00.000Z',
        '2026-12-02T09:00:00.000Z',
        null,
        '2026-12-04T01:00:00.000Z',
      ),
    ).toBe('2026-12-04');
  });
});
