import { WarehouseService } from './warehouse.service';

describe('WarehouseService grouped on-hand metrics', () => {
  it('keeps pending outbound draft weight and volume in stock without hub context', () => {
    const service = Object.create(WarehouseService.prototype) as WarehouseService;
    const row = {
      orderCode: 'DTD2612-0009',
      status: 'INBOUND',
      hubStatus: 'INBOUND',
      totalQuantity: 1,
      inboundQuantity: 1,
      outboundQuantity: 0,
      remainingQuantity: 1,
      totalWeight: 210,
      totalVolume: 2,
      remainingWeight: 0,
      remainingVolume: 0,
      exportedWeight: 0,
      exportedVolume: 0,
      pendingOutboundQuantity: 1,
      pendingOutboundWeight: 210,
      pendingOutboundVolume: 2,
      hubStock: null,
      trips: [],
      inventoryTransactions: [],
    };

    const result = (service as any).aggregateOrderGroup(
      row.orderCode,
      [row],
      'ALL',
    );

    expect(result.totalQuantity).toBe(1);
    expect(result.totalWeight).toBe(210);
    expect(result.totalVolume).toBe(2);
    expect(result.pendingOutboundQuantity).toBe(1);
    expect(result.pendingOutboundWeight).toBe(210);
    expect(result.pendingOutboundVolume).toBe(2);
  });
});
