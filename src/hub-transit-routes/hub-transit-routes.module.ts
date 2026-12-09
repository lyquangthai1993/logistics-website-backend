import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HubsModule } from '../hubs/hubs.module';
import { HubEntity } from '../hubs/infrastructure/persistence/relational/entities/hub.entity';
import { HubTransitRoutesController } from './hub-transit-routes.controller';
import { HubTransitRoutesService } from './hub-transit-routes.service';
import { HubTransitRouteConfigEntity } from './infrastructure/persistence/relational/entities/hub-transit-route-config.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([HubTransitRouteConfigEntity, HubEntity]),
    HubsModule,
  ],
  controllers: [HubTransitRoutesController],
  providers: [HubTransitRoutesService],
})
export class HubTransitRoutesModule {}
