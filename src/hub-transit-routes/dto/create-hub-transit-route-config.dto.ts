import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class CreateHubTransitRouteConfigDto {
  @ApiProperty({ example: 1, description: 'Hub xuất phát' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  originHubId: number;

  @ApiProperty({ example: 2, description: 'Hub nhận' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  destinationHubId: number;

  @ApiProperty({ example: 1, description: 'Số ngày lịch vận chuyển' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  transitDays: number;
}
