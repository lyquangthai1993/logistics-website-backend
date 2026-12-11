import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrderEntity } from './infrastructure/persistence/relational/entities/order.entity';
import { OrderCodeCounterEntity } from './infrastructure/persistence/relational/entities/order-code-counter.entity';
import { UserEntity } from '../users/infrastructure/persistence/relational/entities/user.entity';
import { HubEntity } from '../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { OrdersService } from './orders.service';
import { OrderCodeService } from './order-code.service';
import { OrdersController } from './orders.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { MailModule } from '../mail/mail.module';

import { TripEntity } from '../trips/infrastructure/persistence/relational/entities/trip.entity';
import { TripStopEntity } from '../trips/infrastructure/persistence/relational/entities/trip-stop.entity';
import { OrderInventoryTransactionEntity } from './infrastructure/persistence/relational/entities/order-inventory-transaction.entity';
import { OrderActivityLogEntity } from './infrastructure/persistence/relational/entities/order-activity-log.entity';
import { DailyHubOperationalReportEntity } from './infrastructure/persistence/relational/entities/daily-hub-operational-report.entity';
import { DailyRegionalDispatchReportEntity } from './infrastructure/persistence/relational/entities/daily-regional-dispatch-report.entity';
import { CronJobConfigEntity } from './infrastructure/persistence/relational/entities/cron-job-config.entity';
import { CronJobExecutionLogEntity } from './infrastructure/persistence/relational/entities/cron-job-execution-log.entity';
import { WarehouseHubOrderSummaryEntity } from './infrastructure/persistence/relational/entities/warehouse-hub-order-summary.entity';
import { OrderActivityLogService } from './order-activity-log.service';
import { WarehouseController } from './warehouse.controller';
import { WarehouseService } from './warehouse.service';
import { OperationalLedgerService } from './operational-ledger.service';
import { AdminReportsController } from './admin-reports.controller';
import { AdminReportsService } from './admin-reports.service';
import { ProvincesModule } from '../provinces/provinces.module';
import { HubTransitRouteConfigEntity } from '../hub-transit-routes/infrastructure/persistence/relational/entities/hub-transit-route-config.entity';
import { SuperAdminInterventionAuditEntity } from './infrastructure/persistence/relational/entities/super-admin-intervention-audit.entity';
import { SuperAdminInterventionController } from './super-admin-intervention.controller';
import { SuperAdminInterventionService } from './super-admin-intervention.service';
import { WarehouseStorageFeeConfigEntity } from './infrastructure/persistence/relational/entities/warehouse-storage-fee-config.entity';
import { WarehouseStorageFeeActivationEntity } from './infrastructure/persistence/relational/entities/warehouse-storage-fee-activation.entity';
import { WarehouseStorageFeeOpeningLotEntity } from './infrastructure/persistence/relational/entities/warehouse-storage-fee-opening-lot.entity';
import { WarehouseStorageFeesController } from './warehouse-storage-fees/warehouse-storage-fees.controller';
import { WarehouseStorageFeesService } from './warehouse-storage-fees/warehouse-storage-fees.service';
import { StorageFeeRollupService } from './warehouse-storage-fees/storage-fee-rollup.service';
import { StorageFeeRollupScheduler } from './warehouse-storage-fees/storage-fee-rollup.scheduler';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrderEntity,
      OrderCodeCounterEntity,
      UserEntity,
      HubEntity,
      HubTransitRouteConfigEntity,
      TripEntity,
      TripStopEntity,
      OrderInventoryTransactionEntity,
      OrderActivityLogEntity,
      DailyHubOperationalReportEntity,
      DailyRegionalDispatchReportEntity,
      CronJobConfigEntity,
      CronJobExecutionLogEntity,
      WarehouseHubOrderSummaryEntity,
      SuperAdminInterventionAuditEntity,
      WarehouseStorageFeeConfigEntity,
      WarehouseStorageFeeActivationEntity,
      WarehouseStorageFeeOpeningLotEntity,
    ]),
    NotificationsModule,
    MailModule,
    ProvincesModule,
  ],
  controllers: [
    OrdersController,
    WarehouseController,
    AdminReportsController,
    SuperAdminInterventionController,
    WarehouseStorageFeesController,
  ],
  providers: [
    OrdersService,
    OrderCodeService,
    WarehouseService,
    OperationalLedgerService,
    OrderActivityLogService,
    AdminReportsService,
    SuperAdminInterventionService,
    WarehouseStorageFeesService,
    StorageFeeRollupService,
    StorageFeeRollupScheduler,
  ],
  exports: [
    OrdersService,
    OrderCodeService,
    WarehouseService,
    OperationalLedgerService,
    OrderActivityLogService,
    AdminReportsService,
    TypeOrmModule,
  ],
})
export class OrdersModule {}
