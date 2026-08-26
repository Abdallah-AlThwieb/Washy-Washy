import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, User, UserRole, UserStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as argon2 from 'argon2';
import { authenticator } from 'otplib';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { SmsService } from './sms.service';
import {
  decryptField,
  generateOtp,
  generateReferralCode,
  pepperedHash,
  randomToken,
  safeEquals,
} from '../../common/utils/crypto.util';
import { RATE_LIMITS } from '../../common/business-rules';

/**
 * Roles that must never reach a session through the phone/OTP path — they
 * authenticate with a password plus TOTP from the dashboard instead.
 */
const STAFF_ROLES: UserRole[] = [UserRole.DISPATCHER, UserRole.ADMIN, UserRole.SUPER_ADMIN];


export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface AuthResult extends TokenPair {
  user: {
    id: string;
    phone: string;
    fullName: string | null;
    role: UserRole;
    locale: string;
    isNewUser: boolean;
    hasVehicle: boolean;
  };
}

/** A dummy Argon2 hash used to keep failed logins constant-time. */
const DUMMY_ARGON2_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHR2YWx1ZQ$Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9v';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly sms: SmsService,
  ) {}

  // ───────────────────────────── OTP request ────────────────────────────────

  /**
   * Issue an OTP challenge.
   *
   * Deliberately returns the same shape whether or not the phone is known —
   * the endpoint must not become a user-enumeration oracle.
   */
  async requestOtp(
    rawPhone: string,
    ipHash: string,
    purpose = 'LOGIN',
  ): Promise<{ challengeId: string; expiresInSeconds: number; devCode?: string }> {
    const phone = this.normalisePhone(rawPhone);

    // Two independent limiters: one per phone (SMS cost), one per IP (fraud).
    const perPhone = await this.redis.consume(
      `otp:phone:${pepperedHash(phone, this.pepper)}`,
      RATE_LIMITS.otpRequestPerPhone.limit,
      RATE_LIMITS.otpRequestPerPhone.windowSeconds,
    );
    if (perPhone < 0) {
      throw new BadRequestException({
        code: 'OTP_THROTTLED',
        message: 'Too many verification codes requested. Try again in an hour.',
      });
    }
    const perIp = await this.redis.consume(
      `otp:ip:${ipHash}`,
      RATE_LIMITS.otpRequestPerIp.limit,
      RATE_LIMITS.otpRequestPerIp.windowSeconds,
    );
    if (perIp < 0) {
      throw new BadRequestException({ code: 'OTP_THROTTLED', message: 'Too many requests.' });
    }

    // Invalidate any live challenge for this phone so only the newest works.
    await this.prisma.otpChallenge.updateMany({
      where: { phone, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });

    const ttl = this.config.get<number>('OTP_TTL_SECONDS', 300);
    const devBypass = this.config.get<string>('OTP_DEV_BYPASS_CODE');
    const code = devBypass ?? generateOtp(this.config.get<number>('OTP_LENGTH', 6));

    const challenge = await this.prisma.otpChallenge.create({
      data: {
        phone,
        codeHash: pepperedHash(code, this.pepper),
        purpose,
        expiresAt: new Date(Date.now() + ttl * 1000),
        ipHash,
      },
      select: { id: true },
    });

    await this.sms.sendOtp(phone, code);

    return {
      challengeId: challenge.id,
      expiresInSeconds: ttl,
      // Only ever populated outside production — see configuration guard rails.
      ...(devBypass ? { devCode: code } : {}),
    };
  }

  // ───────────────────────────── OTP verify ─────────────────────────────────

  async verifyOtp(
    challengeId: string,
    code: string,
    context: { ipHash: string; userAgent?: string; deviceId?: string; referralCode?: string },
  ): Promise<AuthResult> {
    const challenge = await this.prisma.otpChallenge.findUnique({ where: { id: challengeId } });

    if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date()) {
      throw new UnauthorizedException({
        code: 'OTP_INVALID',
        message: 'This code has expired. Please request a new one.',
      });
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new UnauthorizedException({
        code: 'OTP_LOCKED',
        message: 'Too many incorrect attempts. Please request a new code.',
      });
    }

    const matches = safeEquals(challenge.codeHash, pepperedHash(code, this.pepper));

    if (!matches) {
      await this.prisma.otpChallenge.update({
        where: { id: challengeId },
        data: { attempts: { increment: 1 } },
      });
      throw new UnauthorizedException({
        code: 'OTP_INVALID',
        message: 'Incorrect code.',
        details: { attemptsRemaining: challenge.maxAttempts - challenge.attempts - 1 },
      });
    }

    await this.prisma.otpChallenge.update({
      where: { id: challengeId },
      data: { consumedAt: new Date() },
    });

    const { user, isNewUser } = await this.findOrCreateUser(challenge.phone, context.referralCode);

    if (user.status === UserStatus.SUSPENDED) {
      throw new ForbiddenException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'This account has been suspended. Please contact support.',
      });
    }

    // Staff never authenticate with an SMS code. SIM-swap is a real attack in
    // the region and this account can issue refunds; it must come through
    // password + TOTP. Without this check, knowing a dispatcher's mobile number
    // is enough to hold their session.
    if (STAFF_ROLES.includes(user.role)) {
      throw new ForbiddenException({
        code: 'STAFF_MUST_USE_PASSWORD_LOGIN',
        message: 'Staff accounts sign in from the dashboard with a password and an authenticator code.',
      });
    }

    const vehicleCount = await this.prisma.vehicle.count({
      where: { ownerId: user.id, deletedAt: null },
    });

    const tokens = await this.issueTokens(user, context);

    return {
      ...tokens,
      user: {
        id: user.id,
        phone: user.phone,
        fullName: user.fullName,
        role: user.role,
        locale: user.locale,
        isNewUser,
        hasVehicle: vehicleCount > 0,
      },
    };
  }

  // ─────────────────────── Staff password + TOTP login ──────────────────────

  /**
   * Web dashboard login. Staff accounts never use SMS OTP — an SMS-only
   * factor is too weak for an account that can refund money.
   */
  async staffLogin(
    email: string,
    password: string,
    totpCode: string | undefined,
    context: { ipHash: string; userAgent?: string },
  ): Promise<AuthResult> {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });

    // Always run a hash comparison so timing does not reveal account existence.
    const passwordOk = await argon2
      .verify(user?.passwordHash ?? DUMMY_ARGON2_HASH, password)
      .catch(() => false);

    const isStaff =
      !!user &&
      STAFF_ROLES.includes(user.role);

    if (!user || !passwordOk || !isStaff || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.mfaEnabled) {
      if (!totpCode) {
        throw new UnauthorizedException({
          code: 'MFA_REQUIRED',
          message: 'Enter your authenticator code.',
        });
      }
      const secret = decryptField(
        user.totpSecretEnc!,
        this.config.getOrThrow<string>('FIELD_ENCRYPTION_KEY'),
      );
      if (!authenticator.verify({ token: totpCode, secret })) {
        throw new UnauthorizedException({
          code: 'MFA_INVALID',
          message: 'Incorrect authenticator code.',
        });
      }
    }

    const tokens = await this.issueTokens(user, context);
    return {
      ...tokens,
      user: {
        id: user.id,
        phone: user.phone,
        fullName: user.fullName,
        role: user.role,
        locale: user.locale,
        isNewUser: false,
        hasVehicle: false,
      },
    };
  }

  // ─────────────────────────── Token lifecycle ──────────────────────────────

  private async issueTokens(
    user: User,
    context: { ipHash: string; userAgent?: string; deviceId?: string },
    familyId: string = randomUUID(),
  ): Promise<TokenPair> {
    const sessionId = randomUUID();
    const jti = randomUUID();

    const accessToken = await this.jwt.signAsync(
      { sub: user.id, role: user.role, phone: user.phone, sid: sessionId, jti },
      {
        secret: this.config.getOrThrow('JWT_ACCESS_SECRET'),
        expiresIn: this.config.get('JWT_ACCESS_TTL', '15m'),
      },
    );

    const refreshToken = randomToken(48);
    const ttlDays = this.config.get<number>('JWT_REFRESH_TTL_DAYS', 60);

    await this.prisma.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        refreshTokenHash: pepperedHash(refreshToken, this.pepper),
        familyId,
        deviceId: context.deviceId,
        userAgent: context.userAgent?.slice(0, 255),
        ipHash: context.ipHash,
        expiresAt: new Date(Date.now() + ttlDays * 86_400_000),
      },
    });

    return { accessToken, refreshToken, expiresIn: this.accessTtlSeconds() };
  }

  /**
   * Rotating refresh with reuse detection.
   *
   * If a refresh token that was already rotated comes back, we assume it was
   * stolen and kill the entire token family — every device in that lineage is
   * logged out. This is the standard defence against refresh-token replay.
   */
  async refresh(
    refreshToken: string,
    context: { ipHash: string; userAgent?: string; deviceId?: string },
  ): Promise<TokenPair> {
    const hash = pepperedHash(refreshToken, this.pepper);
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: hash },
      include: { user: true },
    });

    if (!session) {
      throw new UnauthorizedException({ code: 'REFRESH_INVALID', message: 'Session not found.' });
    }

    if (session.revokedAt) {
      this.logger.warn(
        `Refresh token reuse detected for family ${session.familyId} — revoking family`,
      );
      await this.prisma.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedException({
        code: 'REFRESH_REUSED',
        message: 'Your session has expired for security reasons. Please sign in again.',
      });
    }

    if (session.expiresAt < new Date()) {
      throw new UnauthorizedException({ code: 'REFRESH_EXPIRED', message: 'Session expired.' });
    }
    if (session.user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenException({ code: 'ACCOUNT_INACTIVE', message: 'Account is not active.' });
    }

    const tokens = await this.issueTokens(session.user, context, session.familyId);

    await this.prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    return tokens;
  }

  /** Logout: revoke the session and blacklist the still-valid access token. */
  async logout(sessionId: string, accessJti?: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (accessJti) {
      await this.redis.client.setex(`revoked:${accessJti}`, this.accessTtlSeconds(), '1');
    }
  }

  async logoutAllDevices(userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.redis.client.del(`usr:status:${userId}`);
  }

  // ──────────────────────────────── Helpers ─────────────────────────────────

  private async findOrCreateUser(
    phone: string,
    referralCode?: string,
  ): Promise<{ user: User; isNewUser: boolean }> {
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing) {
      const user = await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          phoneVerifiedAt: existing.phoneVerifiedAt ?? new Date(),
          status:
            existing.status === UserStatus.PENDING_VERIFICATION
              ? UserStatus.ACTIVE
              : existing.status,
        },
      });
      return { user, isNewUser: false };
    }

    const referrer = referralCode
      ? await this.prisma.user.findUnique({ where: { referralCode: referralCode.toUpperCase() } })
      : null;

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          phone,
          phoneVerifiedAt: new Date(),
          status: UserStatus.ACTIVE,
          role: UserRole.CUSTOMER,
          referralCode: await this.uniqueReferralCode(tx),
          referredById: referrer?.id,
        },
      });
      // Every customer gets a wallet up front so top-ups never race a create.
      await tx.wallet.create({ data: { userId: created.id } });
      return created;
    });

    return { user, isNewUser: true };
  }

  private async uniqueReferralCode(tx: Prisma.TransactionClient): Promise<string> {
    for (let i = 0; i < 5; i++) {
      const code = generateReferralCode();
      const clash = await tx.user.findUnique({
        where: { referralCode: code },
        select: { id: true },
      });
      if (!clash) return code;
    }
    // Astronomically unlikely; fall back to a longer code rather than failing signup.
    return `${generateReferralCode()}${generateReferralCode().slice(0, 2)}`;
  }

  /**
   * Normalise Jordanian numbers to E.164.
   * Accepts 07XXXXXXXX, 7XXXXXXXX, 009627..., +9627...
   */
  normalisePhone(input: string): string {
    const digits = input.replace(/[^\d+]/g, '');
    let n = digits.startsWith('+') ? digits.slice(1) : digits;
    if (n.startsWith('00')) n = n.slice(2);
    if (n.startsWith('962')) n = n.slice(3);
    if (n.startsWith('0')) n = n.slice(1);

    // Jordanian mobile numbers are 9 digits starting 77 / 78 / 79.
    if (!/^7[789]\d{7}$/.test(n)) {
      throw new BadRequestException({
        code: 'INVALID_PHONE',
        message: 'Enter a valid Jordanian mobile number (e.g. 079 123 4567).',
      });
    }
    return `+962${n}`;
  }

  private accessTtlSeconds(): number {
    const ttl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const match = /^(\d+)([smhd])$/.exec(ttl);
    if (!match) return 900;
    const n = Number(match[1]);
    return { s: n, m: n * 60, h: n * 3600, d: n * 86400 }[match[2] as 's' | 'm' | 'h' | 'd'];
  }

  private get pepper(): string {
    return this.config.getOrThrow<string>('HASH_PEPPER');
  }
}
