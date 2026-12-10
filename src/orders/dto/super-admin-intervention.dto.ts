import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Min, MinLength } from 'class-validator';

export const interventionEntityTypes = ['ORDER', 'TRIP', 'INVENTORY_TRANSACTION'] as const;
export type InterventionEntityType = (typeof interventionEntityTypes)[number];

export class InterventionReasonDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Lý do cần tối thiểu 5 ký tự.' })
  reason: string;
}

/** Runtime DTO metadata for the intervention route; the public contract uses `reason`. */
export class AdminInterventionOrderUpdateDto {
  @IsOptional()
  @IsString()
  @MinLength(5, { message: 'Lý do cần tối thiểu 5 ký tự.' })
  auditReason: string;

  @IsOptional()
  @IsString()
  @MinLength(5, { message: 'Lý do cần tối thiểu 5 ký tự.' })
  reason: string;

  @IsOptional() @IsInt() @IsPositive() warehouseHubId?: number;
  @IsOptional() @IsInt() @IsPositive() totalQuantity?: number;
  @IsOptional() @IsNumber() @Min(0) totalWeight?: number;
  @IsOptional() @IsNumber() @Min(0) totalVolume?: number;
  @IsOptional() @IsString() goodsDescription?: string;
  @IsOptional() @IsString() route?: string;
  @IsOptional() @IsString() pickupAddress?: string;
  @IsOptional() @IsString() deliveryAddress?: string;
  @IsOptional() @IsString() province?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsString() accompanyingDocs?: string;
  @IsOptional() @IsString() externalNote?: string;
  @IsOptional() @IsBoolean() isExternalVehicleNeeded?: boolean;
  @IsOptional() @IsInt() @IsPositive() originHubId?: number;
  @IsOptional() @IsInt() @IsPositive() destinationHubId?: number;
}

export class InterventionPreviewDto extends InterventionReasonDto {
  @IsString()
  @IsNotEmpty()
  action: string;

  @IsOptional()
  changes?: Record<string, unknown>;
}

export class InterventionStatusDto extends InterventionReasonDto {
  @IsString()
  @IsNotEmpty()
  status: string;
}

export class InterventionTransactionUpdateDto extends InterventionReasonDto {
  @IsOptional()
  @IsInt()
  quantity?: number;

  @IsOptional()
  @IsNumber()
  totalWeight?: number;

  @IsOptional()
  @IsNumber()
  totalVolume?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  destination?: string;

  @IsOptional()
  @IsString()
  licensePlate?: string;

  @IsOptional()
  @IsString()
  driverName?: string;
}

export class InterventionTripUpdateDto extends InterventionReasonDto {
  @IsOptional() @IsString() licensePlate?: string;
  @IsOptional() @IsString() driverName?: string;
  @IsOptional() @IsString() pickupDate?: string;
  @IsOptional() @IsString() pickupTime?: string;
  @IsOptional() @IsString() estimatedDeliveryDate?: string;
  @IsOptional() @IsString() notes?: string;
}

export class InterventionSearchDto {
  @IsIn(interventionEntityTypes)
  type: InterventionEntityType;

  @IsString()
  @IsNotEmpty()
  q: string;
}
