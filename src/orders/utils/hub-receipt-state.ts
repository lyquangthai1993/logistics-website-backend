export interface HubReceiptStateInput {
  receivedHere: number;
  /** Total receipts may include other Hubs and must not control this Hub's state. */
  receivedAll: number;
}

/** Resolve the inbound quantity already received at the viewer's Hub. */
export function getEffectiveReceivedAtViewerHub({
  receivedHere,
}: HubReceiptStateInput): number {
  // A receipt from another Hub must not close this Hub's pending work.
  return Math.max(0, receivedHere);
}
