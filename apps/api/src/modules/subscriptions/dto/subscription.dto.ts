import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TimeWindow } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

export class CreateSubscriptionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  planId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicleId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ minimum: 0, maximum: 6, description: '0 = Sunday … 6 = Saturday' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  preferredDow!: number;

  @ApiProperty({ enum: TimeWindow, default: TimeWindow.NIGHT })
  @IsEnum(TimeWindow)
  preferredWindow!: TimeWindow;
}

export class RescheduleSlotDto {
  @ApiPropertyOptional({ example: '2026-09-04', description: 'New local service date' })
  @IsOptional()
  @IsDateString()
  serviceDate?: string;

  @ApiPropertyOptional({ enum: TimeWindow })
  @IsOptional()
  @IsEnum(TimeWindow)
  window?: TimeWindow;

  @ApiPropertyOptional({ format: 'uuid', description: 'Move this one wash to a different address' })
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Acknowledge that free reschedules for this cycle are used up',
  })
  @IsOptional()
  @IsBoolean()
  acceptFee?: boolean;
}

export class PauseSubscriptionDto {
  @ApiPropertyOptional({ description: 'Defaults to the end of the current billing period' })
  @IsOptional()
  @IsDateString()
  resumeAt?: string;
}

export class CancelSubscriptionDto {
  @ApiPropertyOptional({ example: 'Sold the car' })
  @IsOptional()
  @IsString()
  @Length(0, 255)
  reason?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'End access now instead of at the end of the paid period',
  })
  @IsOptional()
  @IsBoolean()
  immediate?: boolean;
}
