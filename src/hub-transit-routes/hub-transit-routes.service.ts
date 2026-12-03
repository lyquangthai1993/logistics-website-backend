import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { HubEntity } from '../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { CreateHubTransitRouteConfigDto } from './dto/create-hub-transit-route-config.dto';
import { UpdateHubTransitRouteConfigDto } from './dto/update-hub-transit-route-config.dto';
import { HubTransitRouteConfigEntity } from './infrastructure/persistence/relational/entities/hub-transit-route-config.entity';

@Injectable()
export class HubTransitRoutesService {
  constructor(
    @InjectRepository(HubTransitRouteConfigEntity)
    private readonly routeRepository: Repository<HubTransitRouteConfigEntity>,
    @InjectRepository(HubEntity)
    private readonly hubRepository: Repository<HubEntity>,
  ) {}

  findAll(): Promise<HubTransitRouteConfigEntity[]> {
    return this.routeRepository
      .createQueryBuilder('route')
      .leftJoinAndSelect('route.originHub', 'originHub')
      .leftJoinAndSelect('route.destinationHub', 'destinationHub')
      .orderBy('originHub.name', 'ASC')
      .addOrderBy('destinationHub.name', 'ASC')
      .getMany();
  }

  async create(
    dto: CreateHubTransitRouteConfigDto,
  ): Promise<HubTransitRouteConfigEntity> {
    await this.validateHubs(dto.originHubId, dto.destinationHubId);
    await this.ensurePairAvailable(dto.originHubId, dto.destinationHubId);
    const route = this.routeRepository.create({ ...dto, isActive: true });
    return this.routeRepository.save(route);
  }

  async update(
    id: number,
    dto: UpdateHubTransitRouteConfigDto,
  ): Promise<HubTransitRouteConfigEntity> {
    const route = await this.routeRepository.findOne({ where: { id } });
    if (!route) throw new NotFoundException('Không tìm thấy cấu hình tuyến vận chuyển.');

    const originHubId = dto.originHubId ?? route.originHubId;
    const destinationHubId = dto.destinationHubId ?? route.destinationHubId;
    const hubPairChanged =
      originHubId !== route.originHubId ||
      destinationHubId !== route.destinationHubId;
    if (hubPairChanged) {
      await this.validateHubs(originHubId, destinationHubId);
      await this.ensurePairAvailable(originHubId, destinationHubId, id);
    }
    if (dto.isActive === true) {
      await this.validateHubs(originHubId, destinationHubId);
    }

    Object.assign(route, dto);
    return this.routeRepository.save(route);
  }

  private async validateHubs(originHubId: number, destinationHubId: number) {
    if (originHubId === destinationHubId) {
      throw new UnprocessableEntityException(
        'Hub xuất phát và Hub nhận phải khác nhau.',
      );
    }

    const hubs = await this.hubRepository.find({
      where: [
        { id: originHubId, isActive: true },
        { id: destinationHubId, isActive: true },
      ],
    });
    if (new Set(hubs.map((hub) => hub.id)).size !== 2) {
      throw new UnprocessableEntityException(
        'Vui lòng chọn hai Hub đang hoạt động.',
      );
    }
  }

  private async ensurePairAvailable(
    originHubId: number,
    destinationHubId: number,
    exceptId?: number,
  ) {
    const existing = await this.routeRepository.findOne({
      where: { originHubId, destinationHubId },
    });
    if (existing && existing.id !== exceptId) {
      throw new ConflictException(
        'Tuyến giữa hai Hub này đã có cấu hình. Hãy chỉnh sửa cấu hình hiện tại.',
      );
    }
  }
}
