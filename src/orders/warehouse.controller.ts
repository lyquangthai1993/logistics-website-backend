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
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { RolesGuard } from '../roles/roles.guard';
import { Roles } from '../roles/roles.decorator';
import { RoleCode } from '../roles/roles.enum';
import { WarehouseService } from './warehouse.service';
import {
  QuickCreateInboundOrderDto,
  BatchQuickCreateInboundDto,
} from './dto/quick-create-inbound-order.dto';
import { AppendOrderToTripDto } from './dto/append-order-to-trip.dto';
import { AppendStoredOrdersDto } from './dto/append-stored-orders.dto';
import { UpdateTripOrderDestinationDto } from './dto/update-trip-order-destination.dto';
import { Throttle } from '@nestjs/throttler';
import { ConfirmOutboundDto } from './dto/confirm-outbound.dto';

@Throttle({ default: { limit: 600, ttl: 60000 } })
@ApiTags('Warehouse')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({
  path: 'warehouse',
  version: '1',
})
export class WarehouseController {
  constructor(private readonly warehouseService: WarehouseService) {}

  @Get('orders/summary')
  @Roles(
    RoleCode.SUPER_ADMIN,
    RoleCode.WAREHOUSE_MANAGER,
    RoleCode.DISPATCHER,
    RoleCode.FLEET_MANAGER,
  )
  @ApiOperation({
    summary:
      'Lấy tổng số lượng, khối lượng và CBM từ snapshot tổng hợp theo từng Hub',
  })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'Lọc snapshot theo Kho/Hub cụ thể (dành cho Super Admin)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['ALL', 'INBOUND', 'DRAFT', 'COMPLETED_INBOUND'],
    description: 'Lọc tổng theo tab trạng thái đang chọn',
  })
  async getOrdersSummary(
    @Request() req: any,
    @Query('hubId') hubId?: string | number,
    @Query('status') status?: string,
  ) {
    return this.warehouseService.getHubOrderSummary(
      req.user,
      hubId ? Number(hubId) : undefined,
      status,
    );
  }

  @Get('orders')
  @Roles(
    RoleCode.SUPER_ADMIN,
    RoleCode.WAREHOUSE_MANAGER,
    RoleCode.DISPATCHER,
    RoleCode.FLEET_MANAGER,
  )
  @ApiOperation({
    summary:
      'Tra cứu & danh sách hàng hóa trong kho (Freetext + Status + Pagination, tách cột Số lượng, Khối lượng kg, Thể tích CBM)',
  })
  @ApiQuery({
    name: 'flow',
    required: false,
    enum: ['INBOUND', 'OUTBOUND', 'OUTBOUND_LOOKUP'],
  })
  @ApiQuery({
    name: 'ids',
    required: false,
    description: 'Danh sách id đơn, phân tách dấu phẩy',
  })
  @ApiQuery({
    name: 'lookupCodes',
    required: false,
    description: 'Tra cứu chính xác nhiều mã đơn trong flow xuất kho',
  })
  @ApiQuery({ name: 'groupBy', required: false, enum: ['orderCode'] })
  @ApiQuery({
    name: 'isExport',
    required: false,
    type: Boolean,
    description:
      'Chế độ trích xuất toàn bộ dữ liệu đơn hàng lưu kho (bỏ qua giới hạn phân trang 100)',
  })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'Lọc theo Kho/Hub cụ thể (dành cho Super Admin)',
  })
  async getOrders(
    @Request() req: any,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('flow') flow?: 'INBOUND' | 'OUTBOUND' | 'OUTBOUND_LOOKUP',
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('ids') ids?: string,
    @Query('lookupCodes') lookupCodes?: string,
    @Query('groupBy') groupBy?: string,
    @Query('isExport') isExport?: string | boolean,
    @Query('hubId') hubId?: string | number,
  ) {
    return this.warehouseService.getOrders(req.user, {
      search,
      status,
      flow,
      page,
      limit,
      fromDate,
      toDate,
      ids,
      lookupCodes,
      groupBy,
      isExport,
      hubId: hubId ? Number(hubId) : undefined,
    });
  }

  @Get('kpi')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @ApiOperation({
    summary:
      'Lấy chỉ số KPI tổng quan kho (Chờ nhập, Lưu kho, Chờ xuất, Đã xuất)',
  })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'Lọc theo Kho/Hub cụ thể (dành cho Super Admin)',
  })
  async getKpi(
    @Request() req: any,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('hubId') hubId?: string | number,
  ) {
    return this.warehouseService.getKpiStats(req.user, {
      fromDate,
      toDate,
      hubId: hubId ? Number(hubId) : undefined,
    });
  }

  @Get('outbound-trips')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @ApiOperation({
    summary:
      'Bảng chuyến xe xuất kho (SD...) của kho hiện tại: Chờ xử lý (nháp) / Đã xử lý, lọc phụ Xuất khách / Luân chuyển',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['ALL', 'PENDING', 'COMPLETED', 'DELETED'],
  })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: ['ALL', 'CUSTOMER', 'TRANSFER'],
  })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'Lọc theo Kho/Hub cụ thể (dành cho Super Admin)',
  })
  async getOutboundTrips(
    @Request() req: any,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('hubId') hubId?: string | number,
  ) {
    return this.warehouseService.getOutboundTrips(req.user, {
      search,
      status,
      type,
      fromDate,
      toDate,
      page,
      limit,
      hubId: hubId ? Number(hubId) : undefined,
    });
  }

  @Get('inbound-trips')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @ApiOperation({
    summary:
      'Danh sách chuyến xe dừng tại kho hiện tại với trạng thái theo kho (Chờ xử lý / Đã xử lý / Đã xóa) và phân loại nguồn',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['ALL', 'PENDING', 'COMPLETED', 'DELETED'],
  })
  @ApiQuery({ name: 'type', required: false, enum: ['CUSTOMER', 'TRANSFER'] })
  @ApiQuery({ name: 'fromDate', required: false, type: String })
  @ApiQuery({ name: 'toDate', required: false, type: String })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'Lọc theo Kho/Hub cụ thể (dành cho Super Admin)',
  })
  async getInboundTrips(
    @Request() req: any,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('hubId') hubId?: string | number,
  ) {
    return this.warehouseService.getInboundTrips(req.user, {
      search,
      status,
      type,
      fromDate,
      toDate,
      page,
      limit,
      hubId: hubId ? Number(hubId) : undefined,
    });
  }

  @Get('trips/:tripCode/manifest')
  @Roles(
    RoleCode.SUPER_ADMIN,
    RoleCode.WAREHOUSE_MANAGER,
    RoleCode.DISPATCHER,
    RoleCode.FLEET_MANAGER,
  )
  @ApiOperation({
    summary:
      'Bảng kê toàn bộ hàng trên chuyến xe (SD...) theo góc nhìn kho: dòng nhận tại kho, số dự kiến / đã nhận, trạng thái từng trạm',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD12' })
  @ApiQuery({ name: 'hubId', required: false, type: Number })
  async getTripManifest(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Query('hubId') hubId?: number,
  ) {
    return this.warehouseService.getTripManifest(
      req.user,
      tripCode,
      hubId ? Number(hubId) : undefined,
    );
  }

  @Get('trips/:tripCode/history')
  @Roles(
    RoleCode.SUPER_ADMIN,
    RoleCode.WAREHOUSE_MANAGER,
    RoleCode.DISPATCHER,
    RoleCode.FLEET_MANAGER,
  )
  @ApiOperation({
    summary:
      'Xem lịch sử khởi tạo, chỉnh sửa nháp, xác nhận nhập/xuất và cảnh báo đơn chặn của chuyến xe (SD...)',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD1043' })
  async getTripHistory(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
  ) {
    return this.warehouseService.getTripHistory(req.user, tripCode);
  }

  @Post('trips/:tripCode/append-order')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Bốc thêm đơn hàng vào chuyến xe đang chạy (bốc dọc đường hoặc xuất từ Hub). Chỉ khả dụng khi trạm chưa xử lý. Nếu trạm đã Đã xử lý, chỉ SUPER_ADMIN mới có quyền gọi.',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  async appendOrderToTrip(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Body() dto: AppendOrderToTripDto,
  ) {
    return this.warehouseService.appendOrderToTrip(req.user, tripCode, dto);
  }

  @Get('trips/:tripCode/available-outbound-orders')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lấy danh sách các đơn hàng đang lưu tại kho sẵn sàng xuất lên chuyến xe',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  @ApiQuery({
    name: 'hubId',
    required: false,
    type: Number,
    description: 'ID kho xuất của tài khoản đang thao tác',
  })
  async getAvailableOutboundOrders(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Query('hubId') hubId?: number,
  ) {
    return this.warehouseService.getAvailableOutboundOrders(
      req.user,
      tripCode,
      hubId ? Number(hubId) : undefined,
    );
  }

  @Post('trips/:tripCode/append-stored-orders')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Bốc hàng loạt đơn hàng lưu kho sẵn có lên chuyến xe xuất kho. Chỉ khả dụng khi trạm chưa xử lý. Nếu trạm đã Đã xử lý, chỉ SUPER_ADMIN mới có quyền gọi.',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  async appendStoredOrdersToTrip(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Body() dto: AppendStoredOrdersDto,
  ) {
    return this.warehouseService.appendStoredOrdersToTrip(
      req.user,
      tripCode,
      dto,
    );
  }

  @Patch('trips/:tripCode/orders/:orderId/destination')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cập nhật hình thức giao hàng và đích đến cho đơn bốc lên chuyến xe (Giao khách, Hub Cấp 1, Tuyến Xe Bo). Chỉ khả dụng khi trạm chưa xử lý. Nếu trạm đã Đã xử lý, chỉ SUPER_ADMIN mới có quyền gọi.',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  @ApiParam({ name: 'orderId', type: Number, example: 101 })
  async updateTripOrderDestination(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() dto: UpdateTripOrderDestinationDto,
  ) {
    return this.warehouseService.updateTripOrderDestination(
      req.user,
      tripCode,
      orderId,
      dto,
    );
  }

  @Post('trips/:tripCode/transit-step')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cập nhật tiến trình trạm trung chuyển (Transit Stop Lifecycle). Nếu trạm đã Đã xử lý, chỉ SUPER_ADMIN mới có quyền can thiệp.',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  async updateTransitStep(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Body() body: { step: 'INBOUND' | 'OUTBOUND'; action: 'CONFIRM' | 'SKIP' },
  ) {
    return this.warehouseService.updateTransitStep(req.user, tripCode, body);
  }

  @Post('inbound/quick-create')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Tạo nhanh dòng hàng nhập kho từ khách hàng',
  })
  async quickCreateInbound(
    @Request() req: any,
    @Body() dto: QuickCreateInboundOrderDto,
  ) {
    return this.warehouseService.quickCreateInboundOrder(req.user, dto);
  }

  @Post('inbound/batch-create')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Tạo lô hàng nhập kho từ 1 xe (nhiều dòng hàng chung 1 chuyến xe / trip)',
  })
  async batchCreateInbound(
    @Request() req: any,
    @Body() dto: BatchQuickCreateInboundDto,
  ) {
    return this.warehouseService.batchCreateInboundOrders(req.user, dto);
  }

  @Get('inbound/receipt-data')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lấy dữ liệu in ấn phiếu nhập kho A4 theo tripCode, orderCode hoặc invoiceCode',
  })
  async getInboundReceiptData(
    @Request() req: any,
    @Query('tripCode') tripCode?: string,
    @Query('orderCode') orderCode?: string,
    @Query('invoiceCode') invoiceCode?: string,
  ) {
    return this.warehouseService.getInboundReceiptData(req.user, {
      tripCode,
      orderCode,
      invoiceCode,
    });
  }

  @Post('inbound/confirm')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Xác nhận dỡ hàng và nhập vào kho theo từng chuyến xe / biên bản kiểm đếm (chuyển trạng thái LƯU KHO / INBOUND). Khóa thao tác khi trạm đã Đã xử lý trừ SUPER_ADMIN.',
    description:
      'Xác nhận dỡ hàng và nhập kho theo từng chuyến xe hoặc biên bản kiểm đếm thực tế (Tally). Yêu cầu kiểm đếm thực nhận và ghi nhận biên bản chênh lệch nếu có. Không hỗ trợ xác nhận hàng loạt tự do ngoài danh sách.',
  })
  async confirmInbound(@Request() req: any, @Body() body: any) {
    return this.warehouseService.confirmInbound(req.user, body);
  }

  @Post('outbound/confirm')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Xác nhận xuất kho theo từng chuyến xe (Giao khách hàng hoặc Luân chuyển). Yêu cầu đầy đủ thông tin chuyến xe, biển số, tài xế.',
    description:
      'Xác nhận xuất kho theo từng chuyến xe (Giao khách hoặc Luân chuyển liên Hub) sau khi kiểm tra tải trọng, thông tin tài xế và biển số xe. Không hỗ trợ xác nhận hàng loạt ngoài danh sách.',
  })
  async confirmOutbound(@Request() req: any, @Body() dto: ConfirmOutboundDto) {
    return this.warehouseService.confirmOutbound(req.user, dto);
  }

  @Post('outbound/draft')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lưu nháp phiếu xuất kho (chuyến SD... Chờ xử lý, chưa trừ tồn kho). Gửi draftTripCode để cập nhật nháp cũ.',
  })
  async saveOutboundDraft(
    @Request() req: any,
    @Body() dto: ConfirmOutboundDto,
  ) {
    return this.warehouseService.saveOutboundDraft(req.user, dto);
  }

  @Delete('outbound/drafts/:tripCode')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy chuyến nháp xuất kho (chỉ chuyến chưa xuất)' })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD32' })
  async cancelOutboundDraft(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
  ) {
    return this.warehouseService.cancelOutboundDraft(req.user, tripCode);
  }

  @Delete('inbound/drafts/:tripCode')
  @Roles(RoleCode.SUPER_ADMIN, RoleCode.WAREHOUSE_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hủy chuyến nháp nhập kho (chỉ chuyến Chờ xử lý)' })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD49' })
  async cancelInboundDraft(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
  ) {
    return this.warehouseService.cancelInboundDraft(req.user, tripCode);
  }

  @Post('trips/:tripCode/rollback')
  @Roles(RoleCode.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Mở lại chuyến xe đã xử lý về trạng thái Chờ xử lý (Rollback Inbound/Outbound Trip). Chỉ dành riêng cho SUPER_ADMIN.',
    description:
      'Hoàn tác toàn bộ trạng thái chuyến xe, trạng thái đơn hàng và cân bằng lại tồn kho Hub trong sổ cái vận hành.',
  })
  @ApiParam({ name: 'tripCode', type: String, example: 'SD10' })
  async rollbackTrip(
    @Request() req: any,
    @Param('tripCode') tripCode: string,
    @Body() dto?: { reason?: string; hubId?: number },
  ) {
    return this.warehouseService.rollbackTrip(
      req.user,
      tripCode,
      dto,
      req.headers?.authorization,
    );
  }

  @Get('orders/:orderCode/transactions')
  @Roles(
    RoleCode.SUPER_ADMIN,
    RoleCode.WAREHOUSE_MANAGER,
    RoleCode.DISPATCHER,
    RoleCode.FLEET_MANAGER,
  )
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lấy danh sách toàn bộ các dòng giao dịch kho của đơn hàng (bao gồm cả dòng đã xóa mềm)',
  })
  async getOrderTransactions(
    @Request() req: any,
    @Param('orderCode') orderCode: string,
  ) {
    return this.warehouseService.getOrderTransactions(orderCode, req.user);
  }

  @Patch('transactions/:id/quantity')
  @Roles(RoleCode.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Tương thích ngược; từ chối sửa lịch sử giao dịch đã xác nhận, dùng điều chỉnh đơn để tạo phiếu DCH',
  })
  async updateTransactionQuantity(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      quantity: number;
      weight?: number;
      volume?: number;
      reason?: string;
    },
  ) {
    return this.warehouseService.updateTransactionQuantity(
      id,
      body?.quantity,
      req.user,
      body?.reason,
      req.headers?.authorization,
      body?.weight,
      body?.volume,
    );
  }

  @Patch('transactions/:id')
  @Roles(RoleCode.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Tương thích ngược; từ chối sửa lịch sử giao dịch đã xác nhận, dùng điều chỉnh đơn để tạo phiếu DCH',
  })
  async updateTransaction(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body()
    body: {
      quantity: number;
      weight?: number;
      volume?: number;
      reason?: string;
    },
  ) {
    return this.warehouseService.updateTransactionQuantity(
      id,
      body?.quantity,
      req.user,
      body?.reason,
      req.headers?.authorization,
      body?.weight,
      body?.volume,
    );
  }

  @Delete('transactions/:id')
  @Roles(RoleCode.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Xóa mềm dòng giao dịch kho (Chỉ Super Admin, đảm bảo ACID & cập nhật tồn kho)',
  })
  async deleteTransaction(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: { reason?: string },
  ) {
    return this.warehouseService.deleteTransaction(
      id,
      req.user,
      body?.reason,
      req.headers?.authorization,
    );
  }

  @Post('transactions/:id/restore')
  @Roles(RoleCode.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Khôi phục dòng giao dịch kho đã xóa (Chỉ Super Admin, đảm bảo ACID & cập nhật tồn kho)',
  })
  async restoreTransaction(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: { reason?: string },
  ) {
    return this.warehouseService.restoreTransaction(
      id,
      req.user,
      body?.reason,
      req.headers?.authorization,
    );
  }
}
