import { ForbiddenException } from '@nestjs/common';
import { RoleEnum } from '../roles/roles.enum';
import { UserEntity } from '../users/infrastructure/persistence/relational/entities/user.entity';
import { WarehouseService } from './warehouse.service';

describe('WarehouseService transfer draft deletion', () => {
  test('should block a receiving hub from deleting a pending transfer trip', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([{ originHubId: 1 }]),
    };
    const dataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ id: 1 }])
        .mockResolvedValueOnce([{ id: 1 }]),
      transaction: jest.fn((callback: (tx: typeof manager) => unknown) =>
        callback(manager),
      ),
    };
    const service = Object.create(
      WarehouseService.prototype,
    ) as WarehouseService;
    Object.defineProperty(service, 'dataSource', { value: dataSource });
    Object.defineProperty(service, 'resolveUserHubId', {
      value: jest.fn().mockResolvedValue(2),
    });
    const receivingHubUser = {
      id: 42,
      hubId: 2,
      role: { id: RoleEnum.WAREHOUSE_MANAGER },
    } as unknown as UserEntity;

    const error = await service
      .cancelInboundDraft(receivingHubUser, 'SD2698')
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error).toMatchObject({
      message: 'trip luân chuyển, không được xóa',
    });
    expect(manager.query).toHaveBeenCalledTimes(1);
    const permissionQuery = manager.query.mock.calls[0][0] as string;
    expect(permissionQuery).toContain('LIMIT 1 FOR UPDATE');
    expect(permissionQuery).not.toContain('"deletedAt" IS NULL');
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  test('should block a non-origin hub from deleting through the outbound API', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([{ originHubId: 1 }]),
    };
    const dataSource = {
      transaction: jest.fn((callback: (tx: typeof manager) => unknown) =>
        callback(manager),
      ),
    };
    const service = Object.create(
      WarehouseService.prototype,
    ) as WarehouseService;
    Object.defineProperty(service, 'dataSource', { value: dataSource });
    Object.defineProperty(service, 'resolveUserHubId', {
      value: jest.fn().mockResolvedValue(2),
    });
    const receivingHubUser = {
      id: 42,
      hubId: 2,
      role: { id: RoleEnum.WAREHOUSE_MANAGER },
    } as unknown as UserEntity;

    const error = await service
      .cancelOutboundDraft(receivingHubUser, 'SD2698')
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error).toMatchObject({
      message: 'trip luân chuyển, không được xóa',
    });
    expect(manager.query).toHaveBeenCalledTimes(1);
  });
});
