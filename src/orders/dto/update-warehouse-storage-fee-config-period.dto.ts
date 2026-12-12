import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

export class UpdateWarehouseStorageFeeConfigPeriodDto {
  @ApiProperty({
    example: '2026-12-31',
    nullable: true,
    description: 'Để null để áp dụng vô thời hạn',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  toDate: string | null;
}
