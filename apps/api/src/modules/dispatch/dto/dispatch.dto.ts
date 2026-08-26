import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';

export class GeoActionDto {
  @ApiProperty({ example: 31.9539 })
  @Type(() => Number)
  @IsLatitude()
  lat!: number;

  @ApiProperty({ example: 35.9106 })
  @Type(() => Number)
  @IsLongitude()
  lng!: number;
}

export class StartShiftDto extends GeoActionDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Defaults to the cleaner\'s assigned van' })
  @IsOptional()
  @IsUUID()
  vanId?: string;
}

export class PingDto extends GeoActionDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 360 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(360)
  heading?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 300 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(300)
  speedKph?: number;
}

export class CompleteWashDto extends GeoActionDto {
  @ApiProperty({
    description: 'Confirms the parking spot was left dry and clean. Required to complete.',
  })
  @IsBoolean()
  areaLeftDry!: boolean;

  @ApiPropertyOptional({ example: 'Heavy bird droppings on the roof, needed a second pass.' })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  note?: string;
}

export class UnreachableDto extends GeoActionDto {
  @ApiProperty({ example: 'Car not in spot B2-14; called customer twice with no answer.' })
  @IsString()
  @Length(10, 255)
  reason!: string;
}

export class DeclineOfferDto {
  @ApiPropertyOptional({ example: 'Too far from my current route' })
  @IsOptional()
  @IsString()
  @Length(0, 120)
  reason?: string;
}
