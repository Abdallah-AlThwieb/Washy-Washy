import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';

export class CreateLocationDto {
  @ApiProperty({ example: 'Home' })
  @IsString()
  @Length(1, 60)
  label!: string;

  @ApiProperty({ example: 31.9539 })
  @Type(() => Number)
  @IsLatitude()
  lat!: number;

  @ApiProperty({ example: 35.9106 })
  @Type(() => Number)
  @IsLongitude()
  lng!: number;

  @ApiPropertyOptional({ example: 'Abdoun, Al-Sa\'ada St' })
  @IsOptional()
  @IsString()
  @Length(0, 255)
  addressLine?: string;

  @ApiPropertyOptional({ example: 'Zara Tower B' })
  @IsOptional()
  @IsString()
  @Length(0, 80)
  buildingName?: string;

  @ApiPropertyOptional({
    example: 'B2',
    description: 'Parking level. Critical for multi-storey basements.',
  })
  @IsOptional()
  @IsString()
  @Length(0, 24)
  parkingFloor?: string;

  @ApiProperty({
    example: 'Spot 14',
    description: 'Required before booking — this is how the cleaner finds the car.',
  })
  @IsString()
  @Length(1, 24)
  parkingSpot!: string;

  @ApiPropertyOptional({
    example: 'Gate code 4471. Tell the guard it is for the car wash.',
    description: 'Encrypted at rest; released only to the assigned cleaner.',
  })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  accessNotes?: string;

  @ApiPropertyOptional({ description: 'Unlocks the on-site water discount' })
  @IsOptional()
  @IsBoolean()
  hasWaterOutlet?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  hasPowerOutlet?: boolean;

  @ApiPropertyOptional({ description: 'Covered parking — affects the night lighting kit' })
  @IsOptional()
  @IsBoolean()
  isCovered?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateLocationDto extends PartialType(CreateLocationDto) {}
