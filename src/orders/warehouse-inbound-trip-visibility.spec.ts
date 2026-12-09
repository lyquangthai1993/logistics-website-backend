import { RoleEnum } from '../roles/roles.enum';
import { UserEntity } from '../users/infrastructure/persistence/relational/entities/user.entity';
import { WarehouseService } from './warehouse.service';

describe('WarehouseService inbound trip visibility', () => {
  const createService = (queryHubId: number | null, isSuperAdmin = false) => {
    const service = Object.create(
      WarehouseService.prototype,
    ) as WarehouseService;
    const queries: string[] = [];
    (service as any).resolveUserHubId = jest.fn().mockResolvedValue(queryHubId);
    (service as any).sanitizeDateRangeGuard = jest
      .fn()
      .mockReturnValue({ fromDate: null, toDate: null });
    (service as any).dataSource = {
      query: jest.fn().mockImplementation((sql: string) => {
        queries.push(sql);
        return Promise.resolve(sql.includes('COUNT(*)') ? [{ total: 0 }] : []);
      }),
    };
    const user = {
      id: 1,
      hubId: queryHubId,
      role: {
        id: isSuperAdmin ? RoleEnum.SUPER_ADMIN : RoleEnum.WAREHOUSE_MANAGER,
      },
    } as UserEntity;
    return { service, queries, user };
  };

  it('excludes active transfer trips at warehouse stops while leaving customer trips eligible', async () => {
    const { service, queries, user } = createService(3);

    await service.getInboundTrips(user, {});

    expect(queries).toHaveLength(2);
    for (const sql of queries) {
      expect(sql).toContain('receiver_hidden_transfer."type" = \'TRANSFER\'');
      expect(sql).toContain('receiver_hidden_transfer."deletedAt" IS NULL');
      expect(sql).not.toContain('receiver_hidden_transfer."destinationHubId" = ts."hubId"');
      expect(sql).toContain('ts."hubId" = $1');
      expect(sql).not.toContain('NOT g."isTransfer"');
    }
  });

  it('preserves the existing Super Admin inbound audit view', async () => {
    const { service, queries, user } = createService(3, true);

    await service.getInboundTrips(user, {});

    expect(queries).toHaveLength(2);
    for (const sql of queries) {
      expect(sql).not.toContain('receiver_hidden_transfer');
    }
  });
});
