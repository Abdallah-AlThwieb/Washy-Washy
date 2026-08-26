import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider } from '@prisma/client';
import { createHmac } from 'crypto';

import {
  ChargeRequest,
  ChargeResult,
  IPaymentProvider,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from './payment-provider.interface';

/**
 * Zain Cash — Jordanian mobile wallet.
 *
 * Why it matters here: a meaningful slice of the market is underbanked or
 * simply does not use cards online, but almost everyone has a mobile wallet.
 * For a service billed monthly, a wallet is often a better fit than a card
 * that expires or hits a daily online-spend cap.
 *
 * Protocol: a JWT signed with the merchant secret is POSTed to init a
 * transaction; the customer approves in the Zain Cash app and the gateway
 * redirects back with a signed JWT we verify.
 *
 * Note: Zain Cash does not support merchant-initiated recurring debits, so a
 * subscriber paying by wallet is prompted each cycle rather than auto-charged.
 * BillingService handles that via notifyPaymentFailed → customer action.
 */
@Injectable()
export class ZainCashProvider implements IPaymentProvider {
  readonly name = PaymentProvider.ZAIN_CASH;
  readonly supportsRecurring = false;
  readonly requiresCustomerAction = true;

  private readonly logger = new Logger(ZainCashProvider.name);

  constructor(private readonly config: ConfigService) {}

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    try {
      const token = this.signJwt({
        amount: this.toDecimal(request.amountFils),
        serviceType: 'Washy Washy Car Wash',
        msisdn: this.config.getOrThrow<string>('ZAINCASH_MERCHANT_MSISDN'),
        orderId: request.referenceId,
        redirectUrl: request.returnUrl ?? `${this.config.get('PUBLIC_URL')}/payments/zaincash/return`,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60 * 60 * 4,
      });

      const body = new URLSearchParams({
        token,
        merchantId: this.config.getOrThrow<string>('ZAINCASH_MERCHANT_ID'),
        lang: 'ar',
      });

      const res = await fetch(`${this.baseUrl}/transaction/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(20_000),
      });

      const data = (await res.json()) as any;

      if (!data.id) {
        return {
          success: false,
          status: 'FAILED',
          failureCode: data.err?.name ?? 'INIT_FAILED',
          failureMessage: data.err?.msg ?? 'Zain Cash could not start this payment.',
          raw: data,
        };
      }

      return {
        success: true,
        status: 'PENDING_CUSTOMER_ACTION',
        providerOrderId: data.id,
        redirectUrl: `${this.baseUrl}/transaction/pay?id=${data.id}`,
        raw: data,
      };
    } catch (err) {
      this.logger.error(`Zain Cash init failed: ${(err as Error).message}`);
      return {
        success: false,
        status: 'FAILED',
        failureCode: 'GATEWAY_UNREACHABLE',
        failureMessage: 'Zain Cash could not be reached. Please try again.',
      };
    }
  }

  async refund(_request: RefundRequest): Promise<RefundResult> {
    // Zain Cash reversals are a manual merchant-portal operation; we credit the
    // in-app wallet instead so the customer is made whole immediately.
    return {
      success: false,
      failureCode: 'MANUAL_REFUND_REQUIRED',
      failureMessage: 'Zain Cash refunds are issued as wallet credit.',
    };
  }

  verifyWebhook(rawBody: Buffer | string, _headers: Record<string, string>): WebhookVerification {
    try {
      const parsed =
        typeof rawBody === 'string' ? JSON.parse(rawBody) : JSON.parse(rawBody.toString());
      const claims = this.verifyJwt(parsed.token);

      if (!claims) {
        return { valid: false, externalId: '', eventType: 'unknown', raw: null };
      }

      const statusMap: Record<string, WebhookVerification['status']> = {
        success: 'CAPTURED',
        completed: 'CAPTURED',
        failed: 'FAILED',
        pending: undefined as never,
      };

      return {
        valid: true,
        externalId: claims.id,
        eventType: 'ZAINCASH_TRANSACTION',
        referenceId: claims.orderid ?? claims.orderId,
        status: statusMap[String(claims.status).toLowerCase()] ?? 'FAILED',
        amountFils: claims.amount ? Math.round(parseFloat(claims.amount) * 1000) : undefined,
        providerRef: claims.id,
        raw: claims,
      };
    } catch {
      return { valid: false, externalId: '', eventType: 'unknown', raw: null };
    }
  }

  // ─────────────────────────────── JWT ──────────────────────────────────────

  private signJwt(payload: Record<string, unknown>): string {
    const header = this.b64({ alg: 'HS256', typ: 'JWT' });
    const body = this.b64(payload);
    const signature = createHmac('sha256', this.secret).update(`${header}.${body}`).digest('base64url');
    return `${header}.${body}.${signature}`;
  }

  /** Verifies the HMAC before trusting a single claim in the token. */
  private verifyJwt(token: string): any | null {
    const [header, body, signature] = String(token).split('.');
    if (!header || !body || !signature) return null;

    const expected = createHmac('sha256', this.secret)
      .update(`${header}.${body}`)
      .digest('base64url');

    // Length-equal comparison; a mismatch here means a forged callback.
    if (expected.length !== signature.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    if (diff !== 0) return null;

    return JSON.parse(Buffer.from(body, 'base64url').toString());
  }

  private b64(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString('base64url');
  }

  private toDecimal(fils: number): string {
    return (fils / 1000).toFixed(3);
  }

  private get baseUrl(): string {
    return this.config.get<string>('ZAINCASH_BASE_URL', 'https://api.zaincash.iq');
  }
  private get secret(): string {
    return this.config.getOrThrow<string>('ZAINCASH_SECRET');
  }
}
