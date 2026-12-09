import { PartialType } from '@nestjs/swagger';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateHubTransitRouteConfigDto } from './create-hub-transit-route-config.dto';

export class UpdateHubTransitRouteConfigDto extends PartialType(
  CreateHubTransitRouteConfigDto,
) {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
