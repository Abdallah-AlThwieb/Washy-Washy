import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { SIZE_CLASSES } from '../../../common/business-rules';

export class CreateVehicleDto {
  @ApiProperty({ example: '21-45678', description: 'Accepts Arabic-Indic digits and any separator' })
  @IsString()
  @Length(4, 20)
  plateNumber!: string;

  @ApiPropertyOptional({ example: '21' })
  @IsOptional()
  @IsString()
  @Length(1, 8)
  plateRegion?: string;

  @ApiProperty({ example: 'Toyota' })
  @IsString()
  @Length(1, 40)
  make!: string;

  @ApiProperty({ example: 'Camry' })
  @IsString()
  @Length(1, 40)
  model!: string;

  @ApiPropertyOptional({ example: 2021, minimum: 1970 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1970)
  @Max(new Date().getFullYear() + 1)
  year?: number;

  @ApiProperty({ example: 'White' })
  @IsString()
  @Length(1, 24)
  color!: string;

  @ApiPropertyOptional({
    enum: SIZE_CLASSES,
    description: 'Inferred from make/model when omitted. Drives pricing.',
  })
  @IsOptional()
  @IsIn(SIZE_CLASSES as unknown as string[])
  sizeClass?: string;

  @ApiPropertyOptional({ example: 'Ceramic coated — no brushes please.' })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  notes?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateVehicleDto extends PartialType(CreateVehicleDto) {}
