import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe,
  Patch, Post, Query, Request, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { Roles } from '../roles/roles.decorator';
import { RoleCode } from '../roles/roles.enum';
import { RolesGuard } from '../roles/roles.guard';
import {
  AdminInterventionOrderUpdateDto, InterventionPreviewDto, InterventionReasonDto, InterventionSearchDto,
  InterventionStatusDto, InterventionTransactionUpdateDto, InterventionTripUpdateDto,
} from './dto/super-admin-intervention.dto';
import { SuperAdminInterventionService } from './super-admin-intervention.service';

@ApiBearerAuth()
@ApiTags('SUPER_ADMIN Interventions')
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Roles(RoleCode.SUPER_ADMIN)
@Controller({ path: 'admin/interventions', version: '1' })
export class SuperAdminInterventionController {
  constructor(private readonly service: SuperAdminInterventionService) {}

  @Get('search')
  @ApiOperation({ summary: 'Tra cứu một đơn hàng, dòng chuyến hoặc giao dịch tồn kho' })
  search(@Query() query: InterventionSearchDto) {
    return this.service.search(query.type, query.q);
  }

  @Get(':type/:id/audit')
  audit(@Param('type') type: any, @Param('id', ParseIntPipe) id: number) {
    return this.service.audit(type, id);
  }

  @Get(':type/:id')
  detail(@Param('type') type: any, @Param('id', ParseIntPipe) id: number) {
    return this.service.detail(type, id);
  }

  @Post(':type/:id/preview')
  @HttpCode(HttpStatus.OK)
  preview(@Param('type') type: any, @Param('id', ParseIntPipe) id: number, @Body() body: InterventionPreviewDto) {
    return this.service.preview(type, id, body.action, body.changes, body.reason);
  }

  @Patch('orders/:id/fields')
  updateOrder(@Param('id', ParseIntPipe) id: number, @Body() body: AdminInterventionOrderUpdateDto, @Request() req: any) {
    return this.service.updateOrder(id, { ...body, reason: body.reason || body.auditReason }, req.user, req.headers?.authorization);
  }

  @Post('orders/:id/status-transition')
  @HttpCode(HttpStatus.OK)
  transitionOrder(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionStatusDto, @Request() req: any) {
    return this.service.transition('ORDER', id, body.status, body.reason, req.user);
  }

  @Post('orders/:id/status-force-set')
  @HttpCode(HttpStatus.OK)
  forceOrderStatus(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionStatusDto, @Request() req: any) {
    return this.service.forceStatus('ORDER', id, body.status, body.reason, req.user);
  }

  @Patch('trips/:id/fields')
  updateTrip(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionTripUpdateDto, @Request() req: any) {
    return this.service.updateTrip(id, body, req.user);
  }

  @Post('trips/:id/status-transition')
  @HttpCode(HttpStatus.OK)
  transitionTrip(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionStatusDto, @Request() req: any) {
    return this.service.transition('TRIP', id, body.status, body.reason, req.user);
  }

  @Post('trips/:id/status-force-set')
  @HttpCode(HttpStatus.OK)
  forceTripStatus(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionStatusDto, @Request() req: any) {
    return this.service.forceStatus('TRIP', id, body.status, body.reason, req.user);
  }

  @Patch('inventory-transactions/:id')
  updateTransaction(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionTransactionUpdateDto, @Request() req: any) {
    return this.service.updateTransaction(id, body, req.user, 'UPDATE_FIELDS');
  }

  @Delete('inventory-transactions/:id')
  @HttpCode(HttpStatus.OK)
  deleteTransaction(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionReasonDto, @Request() req: any) {
    return this.service.updateTransaction(id, body, req.user, 'SOFT_DELETE');
  }

  @Post('inventory-transactions/:id/restore')
  @HttpCode(HttpStatus.OK)
  restoreTransaction(@Param('id', ParseIntPipe) id: number, @Body() body: InterventionReasonDto, @Request() req: any) {
    return this.service.updateTransaction(id, body, req.user, 'RESTORE');
  }
}
