import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { RolesGuard } from '../../roles/roles.guard';
import { Roles } from '../../roles/roles.decorator';
import { RoleCode } from '../../roles/roles.enum';
import { CreateWarehouseStorageFeeConfigDto } from '../dto/create-warehouse-storage-fee-config.dto';
import { UpdateWarehouseStorageFeeConfigPeriodDto } from '../dto/update-warehouse-storage-fee-config-period.dto';
import { WarehouseStorageFeeReportQueryDto } from '../dto/warehouse-storage-fee-report-query.dto';
import { WarehouseStorageFeesService } from './warehouse-storage-fees.service';

@ApiTags('Warehouse Storage Fees')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'warehouse/storage-fees', version: '1' })
export class WarehouseStorageFeesController {
  constructor(private readonly storageFees: WarehouseStorageFeesService) {}

  @Get('report')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @ApiOperation({ summary: 'Báo cáo phí lưu kho theo lô và Hub' })
  async report(
    @Request() request: any,
    @Query() query: WarehouseStorageFeeReportQueryDto,
  ) {
    return this.storageFees.getReport(request.user, query);
  }

  @Get('export')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @ApiOperation({
    summary: 'Lấy toàn bộ dữ liệu báo cáo theo cùng bộ lọc để xuất Excel',
  })
  async export(
    @Request() request: any,
    @Query() query: WarehouseStorageFeeReportQueryDto,
  ) {
    return this.storageFees.getReport(request.user, query, true);
  }

  @Get('config')
  @Roles(RoleCode.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Xem các phiên bản đơn giá và ngày miễn phí của Hub',
  })
  @ApiQuery({ name: 'hubId', required: true, type: Number })
  async getConfig(
    @Request() request: any,
    @Query('hubId', ParseIntPipe) hubId: number,
  ) {
    return this.storageFees.getConfiguration(request.user, hubId);
  }

  @Post('config/:hubId')
  @Roles(RoleCode.SUPER_ADMIN)
  @ApiOperation({ summary: 'Tạo phiên bản đơn giá mới, không ghi đè lịch sử' })
  async createConfig(
    @Request() request: any,
    @Param('hubId', ParseIntPipe) hubId: number,
    @Body() dto: CreateWarehouseStorageFeeConfigDto,
  ) {
    return this.storageFees.createConfigurationVersion(
      request.user,
      hubId,
      dto,
    );
  }

  @Patch('config/:hubId/:configId/period')
  @Roles(RoleCode.SUPER_ADMIN)
  @ApiOperation({ summary: 'Cập nhật ngày kết thúc của khoảng đơn giá' })
  async updateConfigPeriod(
    @Request() request: any,
    @Param('hubId', ParseIntPipe) hubId: number,
    @Param('configId', ParseIntPipe) configId: number,
    @Body() body: UpdateWarehouseStorageFeeConfigPeriodDto,
  ) {
    return this.storageFees.updateConfigurationInterval(
      request.user,
      hubId,
      configId,
      body.toDate,
    );
  }

  @Post('hubs/:hubId/activate')
  @Roles(RoleCode.SUPER_ADMIN)
  @ApiOperation({ summary: 'Chốt tồn mở đầu và bật theo dõi phí cho Hub' })
  async activate(
    @Request() request: any,
    @Param('hubId', ParseIntPipe) hubId: number,
  ) {
    return this.storageFees.activateHub(request.user, hubId);
  }
}
