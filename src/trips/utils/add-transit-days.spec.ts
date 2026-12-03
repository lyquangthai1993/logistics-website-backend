import { addTransitDays } from './add-transit-days';

describe('addTransitDays', () => {
  it('counts weekends as calendar days', () => {
    expect(addTransitDays('2026-12-04', 2)).toBe('2026-12-06');
    expect(addTransitDays('2026-12-05', 2)).toBe('2026-12-07');
  });

  it('crosses month and year boundaries', () => {
    expect(addTransitDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('rejects malformed dates and non-positive durations', () => {
    expect(addTransitDays('2026-02-30', 1)).toBeNull();
    expect(addTransitDays('not-a-date', 1)).toBeNull();
    expect(addTransitDays('2026-12-02', 0)).toBeNull();
  });
});
