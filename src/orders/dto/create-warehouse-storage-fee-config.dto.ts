import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class CreateWarehouseStorageFeeConfigDto {
  @ApiProperty({
    example: 7000,
    description: 'Đơn giá VND cho mỗi tấn mỗi ngày',
  })
  @IsString()
  @Matches(/^\d{1,18}(?:\.\d{1,6})?$/, {
    message: 'Đơn giá phải là số không âm, tối đa 6 chữ số thập phân.',
  })
  feePerTonDay: string;

  @ApiProperty({ example: 7, minimum: 0, maximum: 3650 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  freeDays: number;

  @ApiProperty({ example: '2026-12-10', description: 'Ngày bắt đầu áp dụng' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fromDate?: string;

  @ApiProperty({ required: false, deprecated: true })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  effectiveFrom?: string;

  @ApiProperty({
    example: '2026-12-31',
    required: false,
    nullable: true,
    description: 'Ngày kết thúc áp dụng, bỏ trống để áp dụng vô thời hạn',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  toDate?: string | null;
}
