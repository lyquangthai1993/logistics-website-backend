import { availableTripReceiptQuantity } from "./warehouse.service";

describe("warehouse additional receipt quantity", () => {
  test("keeps the unreceived trip allocation available for a follow-up receipt", () => {
    expect(availableTripReceiptQuantity(46, 43)).toBe(3);
  });

  test("closes the allocation after all trip packages are received", () => {
    expect(availableTripReceiptQuantity(46, 46)).toBe(0);
  });

  test("never exposes a negative receipt remainder after an over-counted ledger", () => {
    expect(availableTripReceiptQuantity(46, 49)).toBe(0);
  });

  test("does not invent a trip limit when allocation is unavailable", () => {
    expect(availableTripReceiptQuantity(null, 43)).toBeNull();
  });
});
