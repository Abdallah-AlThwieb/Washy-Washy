import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentProvider } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';

export class CheckoutDto {
  @ApiProperty({
    enum: PaymentProvider,
    description: 'HYPERPAY for cards/Apple Pay, WALLET for balance, CASH on completion.',
  })
  @IsEnum(PaymentProvider)
  provider!: PaymentProvider;

  @ApiPropertyOptional({ format: 'uuid', description: 'Pay for a one-time booking' })
  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Activate a monthly plan' })
  @IsOptional()
  @IsUUID()
  subscriptionId?: string;

  @ApiPropertyOptional({
    description: 'Wallet top-up amount in fils (1.000 JD = 1000)',
    minimum: 1000,
    maximum: 500000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(500000)
  topUpFils?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Tokenise the card for future one-tap and recurring charges',
  })
  @IsOptional()
  @IsBoolean()
  saveCard?: boolean;

  @ApiPropertyOptional({ description: 'Client-generated; also sent as the Idempotency-Key header' })
  @IsOptional()
  @IsString()
  @Length(8, 80)
  idempotencyKey?: string;
}

export class TopUpDto {
  @ApiProperty({ minimum: 1000, maximum: 500000 })
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(500000)
  amountFils!: number;

  @ApiProperty({ enum: PaymentProvider })
  @IsEnum(PaymentProvider)
  provider!: PaymentProvider;
}
