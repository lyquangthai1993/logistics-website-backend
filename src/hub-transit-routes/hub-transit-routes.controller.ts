import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../roles/roles.decorator';
import { RoleCode } from '../roles/roles.enum';
import { RolesGuard } from '../roles/roles.guard';
import { CreateHubTransitRouteConfigDto } from './dto/create-hub-transit-route-config.dto';
import { UpdateHubTransitRouteConfigDto } from './dto/update-hub-transit-route-config.dto';
import { HubTransitRoutesService } from './hub-transit-routes.service';
import { HubTransitRouteConfigEntity } from './infrastructure/persistence/relational/entities/hub-transit-route-config.entity';

@ApiBearerAuth()
@ApiTags('Hub Transit Routes')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(RoleCode.SUPER_ADMIN)
@Controller({ path: 'hub-transit-routes', version: '1' })
export class HubTransitRoutesController {
  constructor(private readonly routesService: HubTransitRoutesService) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: [HubTransitRouteConfigEntity] })
  findAll(): Promise<HubTransitRouteConfigEntity[]> {
    return this.routesService.findAll();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body() dto: CreateHubTransitRouteConfigDto,
  ): Promise<HubTransitRouteConfigEntity> {
    return this.routesService.create(dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateHubTransitRouteConfigDto,
  ): Promise<HubTransitRouteConfigEntity> {
    return this.routesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Đã xóa cấu hình tuyến vận chuyển.' })
  async remove(@Param('id', ParseIntPipe) id: number): Promise<void> {
    await this.routesService.remove(id);
  }
}
