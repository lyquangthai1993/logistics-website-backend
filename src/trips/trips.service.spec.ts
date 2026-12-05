import { BadRequestException } from '@nestjs/common';
import { TripsService } from './trips.service';

describe('TripsService province integrity', () => {
  const createService = (order: Record<string, unknown> | null) => {
    const tripRepository = {
      create: jest.fn((trip) => trip),
      save: jest.fn().mockImplementation((trip) => Promise.resolve(trip)),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const orderRepository = {
      findOne: jest.fn().mockResolvedValue(order),
    };
    const ledgerService = {
      generateTripCode: jest.fn().mockResolvedValue('SD-TEST'),
    };

    const service = new TripsService(
      tripRepository as never,
      orderRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      ledgerService as never,
      {} as never,
    );

    return { service, tripRepository, ledgerService };
  };

  it('should reject creating a trip for an order with a blank province', async () => {
    const { service, tripRepository, ledgerService } = createService({
      id: 42,
      province: '   ',
      originHubId: 1,
      destinationHubId: null,
    });

    await expect(
      service.create({ orderId: 42, weightAllocated: 0, volumeAllocated: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ledgerService.generateTripCode).not.toHaveBeenCalled();
    expect(tripRepository.save).not.toHaveBeenCalled();
  });

  it('should reject split trips for an order with a missing province', async () => {
    const { service, tripRepository, ledgerService } = createService({
      id: 42,
      province: null,
      originHubId: 1,
      destinationHubId: null,
    });

    await expect(
      service.createSplit({
        orderId: 42,
        trips: [
          { orderId: 42, weightAllocated: 0, volumeAllocated: 0 },
          { orderId: 42, weightAllocated: 0, volumeAllocated: 0 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tripRepository.delete).not.toHaveBeenCalled();
    expect(ledgerService.generateTripCode).not.toHaveBeenCalled();
    expect(tripRepository.save).not.toHaveBeenCalled();
  });
});
