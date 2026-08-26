import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TimeWindow } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * These were inline object types on the controller, which means the global
 * ValidationPipe had nothing to validate against: `window: "BREAKFAST"` or a
 * negative cap would have gone straight to Prisma.
 */
export class SetZoneCapacityDto {
  /** 0 = Sunday … 6 = Saturday (the Amman week starts Sunday). */
  @ApiProperty({ minimum: 0, maximum: 6, example: 4 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

  @ApiProperty({ enum: TimeWindow })
  @IsEnum(TimeWindow)
  window!: TimeWindow;

  /** 0 closes the window entirely, which is a legitimate ops action. */
  @ApiProperty({ minimum: 0, maximum: 500, example: 25 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  maxJobs!: number;
}

export class RefillVanDto {
  /** Omitted means "filled to capacity", which is the normal depot action. */
  @ApiPropertyOptional({ minimum: 1, maximum: 2000, example: 400 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2000)
  litres?: number;
}
