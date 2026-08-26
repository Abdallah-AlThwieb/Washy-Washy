import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';

export class RequestOtpDto {
  @ApiProperty({ example: '0791234567', description: 'Jordanian mobile number, any common format' })
  @IsString()
  @IsNotEmpty()
  @Length(9, 20)
  phone!: string;

  @ApiPropertyOptional({ example: 'A3F9KX', description: 'Referral code from an existing customer' })
  @IsOptional()
  @IsString()
  @Length(4, 12)
  referralCode?: string;
}

export class VerifyOtpDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ example: '482915' })
  @IsString()
  @Matches(/^\d{4,8}$/, { message: 'code must be 4-8 digits' })
  code!: string;

  @ApiPropertyOptional({ description: 'Stable per-install id, used for session hygiene' })
  @IsOptional()
  @IsString()
  @Length(8, 128)
  deviceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(4, 12)
  referralCode?: string;
}

export class RefreshDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  refreshToken!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(8, 128)
  deviceId?: string;
}

export class StaffLoginDto {
  @ApiProperty({ example: 'ops@washywashy.jo' })
  @IsEmail()
  email!: string;

  @ApiProperty()
  @IsString()
  @Length(10, 128)
  password!: string;

  @ApiPropertyOptional({ example: '123456', description: 'TOTP code when MFA is enabled' })
  @IsOptional()
  @Matches(/^\d{6}$/)
  totpCode?: string;
}

export class RegisterDeviceDto {
  @ApiProperty()
  @IsString()
  @Length(10, 255)
  fcmToken!: string;

  @ApiProperty({ enum: ['ios', 'android'] })
  @IsString()
  @Matches(/^(ios|android)$/)
  platform!: string;

  @ApiPropertyOptional({ example: '1.4.2' })
  @IsOptional()
  @IsString()
  @Length(1, 20)
  appVersion?: string;
}
