import { Body, Controller, Delete, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import {
  RefreshDto,
  RegisterDeviceDto,
  RequestOtpDto,
  StaffLoginDto,
  VerifyOtpDto,
} from './dto/auth.dto';
import { AuthenticatedUser, CurrentUser, Public, RateLimit } from '../../common/decorators';
import { clientIp } from '../../common/guards/rate-limit.guard';
import { pepperedHash } from '../../common/utils/crypto.util';
import { RATE_LIMITS } from '../../common/business-rules';

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly users: UsersService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('otp/request')
  @HttpCode(200)
  @RateLimit({ ...RATE_LIMITS.otpRequestPerIp, by: 'ip' })
  @ApiOperation({ summary: 'Send a one-time code to a Jordanian mobile number' })
  async requestOtp(@Body() dto: RequestOtpDto, @Req() req: any) {
    return this.auth.requestOtp(dto.phone, this.ipHash(req));
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  @RateLimit({ ...RATE_LIMITS.otpVerifyPerChallenge, by: 'ip' })
  @ApiOperation({ summary: 'Exchange an OTP for an access + refresh token pair' })
  async verifyOtp(@Body() dto: VerifyOtpDto, @Req() req: any) {
    return this.auth.verifyOtp(dto.challengeId, dto.code, {
      ipHash: this.ipHash(req),
      userAgent: req.headers['user-agent'],
      deviceId: dto.deviceId,
      referralCode: dto.referralCode,
    });
  }

  @Public()
  @Post('staff/login')
  @HttpCode(200)
  @RateLimit({ limit: 10, windowSeconds: 900, by: 'ip' })
  @ApiOperation({ summary: 'Admin dashboard login (password + optional TOTP)' })
  async staffLogin(@Body() dto: StaffLoginDto, @Req() req: any) {
    return this.auth.staffLogin(dto.email, dto.password, dto.totpCode, {
      ipHash: this.ipHash(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @RateLimit({ limit: 60, windowSeconds: 3600, by: 'ip' })
  @ApiOperation({ summary: 'Rotate a refresh token' })
  async refresh(@Body() dto: RefreshDto, @Req() req: any) {
    return this.auth.refresh(dto.refreshToken, {
      ipHash: this.ipHash(req),
      userAgent: req.headers['user-agent'],
      deviceId: dto.deviceId,
    });
  }

  @ApiBearerAuth('access-token')
  @Post('logout')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(@CurrentUser() user: AuthenticatedUser, @Req() req: any): Promise<void> {
    const jti = this.decodeJti(req.headers.authorization);
    await this.auth.logout(user.sessionId, jti);
  }

  @ApiBearerAuth('access-token')
  @Post('logout/all')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign out of every device' })
  async logoutAll(@CurrentUser('id') userId: string): Promise<void> {
    await this.auth.logoutAllDevices(userId);
  }

  @ApiBearerAuth('access-token')
  @Get('me')
  @ApiOperation({ summary: 'Current user profile, vehicles, wallet and active subscription' })
  async me(@CurrentUser('id') userId: string) {
    return this.users.getProfile(userId);
  }

  @ApiBearerAuth('access-token')
  @Post('devices')
  @HttpCode(201)
  @ApiOperation({ summary: 'Register an FCM token for push notifications' })
  async registerDevice(@CurrentUser('id') userId: string, @Body() dto: RegisterDeviceDto) {
    return this.users.registerDevice(userId, dto);
  }

  @ApiBearerAuth('access-token')
  @Delete('account')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Request account deletion (PDPL right to erasure)',
    description:
      'PII is scrubbed and sessions revoked immediately. Financial records are retained ' +
      'for the statutory period required by Jordanian tax law, keyed only to an opaque id.',
  })
  async deleteAccount(@CurrentUser('id') userId: string) {
    return this.users.requestDeletion(userId);
  }

  // ── helpers ──

  private ipHash(req: any): string {
    return pepperedHash(clientIp(req), this.config.getOrThrow<string>('HASH_PEPPER'));
  }

  /** Pull the jti out of the presented token so logout can deny-list it. */
  private decodeJti(header?: string): string | undefined {
    if (!header?.startsWith('Bearer ')) return undefined;
    try {
      const payload = header.slice(7).split('.')[1];
      return JSON.parse(Buffer.from(payload, 'base64url').toString()).jti;
    } catch {
      return undefined;
    }
  }
}
