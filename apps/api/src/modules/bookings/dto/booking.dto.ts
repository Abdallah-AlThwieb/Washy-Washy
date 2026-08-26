import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BookingStatus, TimeWindow } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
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

export class QuoteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  vehicleId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  packageId!: string;

  @ApiProperty({ enum: TimeWindow })
  @IsEnum(TimeWindow)
  window!: TimeWindow;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isInstant?: boolean;

  @ApiPropertyOptional({ description: 'Overrides the saved answer for this booking only' })
  @IsOptional()
  @IsBoolean()
  siteWaterAvailable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sitePowerAvailable?: boolean;

  @ApiPropertyOptional({ example: 'NIGHT20' })
  @IsOptional()
  @IsString()
  @Length(3, 24)
  @Transform(({ value }) => value?.toUpperCase())
  promoCode?: string;
}

export class CreateBookingDto extends QuoteDto {
  @ApiPropertyOptional({
    example: '2026-09-02',
    description: 'Local Asia/Amman service date. Required unless isInstant is true.',
  })
  @IsOptional()
  @IsDateString()
  serviceDate?: string;

  @ApiPropertyOptional({ example: 'The car is behind the black Kia, near the lift.' })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  customerNote?: string;
}

export class CancelBookingDto {
  @ApiPropertyOptional({ example: 'Plans changed' })
  @IsOptional()
  @IsString()
  @Length(0, 255)
  reason?: string;
}

export class ListBookingsDto {
  @ApiPropertyOptional({ enum: BookingStatus, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(BookingStatus, { each: true })
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value).split(',')))
  status?: BookingStatus[];

  @ApiPropertyOptional({ default: 20, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  take?: number;

  @ApiPropertyOptional({ description: 'Booking id to page after' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class AvailabilityQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;

  @ApiProperty({ example: '2026-09-02' })
  @IsDateString()
  from!: string;

  @ApiPropertyOptional({ default: 7, maximum: 14 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(14)
  days?: number;
}
