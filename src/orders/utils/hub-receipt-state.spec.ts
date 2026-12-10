import { getEffectiveReceivedAtViewerHub } from './hub-receipt-state';

describe('inbound receipt state for the viewer Hub', () => {
  it('keeps a line confirmable when its receipts exist at another Hub only', () => {
    expect(
      getEffectiveReceivedAtViewerHub({
        receivedHere: 0,
        receivedAll: 6,
      }),
    ).toBe(0);
  });

  it('returns only the quantity already received at the viewer Hub', () => {
    expect(
      getEffectiveReceivedAtViewerHub({
        receivedHere: 2,
        receivedAll: 6,
      }),
    ).toBe(2);
  });
});
