import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider } from '@prisma/client';
import { createDecipheriv } from 'crypto';

import {
  ChargeRequest,
  ChargeResult,
  IPaymentProvider,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from './payment-provider.interface';

/**
 * HyperPay (OPPWA) — the primary card acquirer for Jordan.
 *
 * Why HyperPay: it is the gateway most Jordanian acquiring banks (Arab Bank,
 * Bank al Etihad, Capital Bank) actually front, it settles in JOD, and it
 * supports Apple Pay, MADA-style local schemes, tokenised recurring billing
 * and 3-D Secure 2 out of one integration.
 *
 * Integration model: COPYandPAY. We create a checkout server-side, hand the
 * short-lived checkoutId to the mobile SDK, and the card data goes from the
 * device straight to HyperPay. Card numbers never touch our servers, which
 * keeps us in PCI-DSS SAQ-A rather than SAQ-D — a materially different
 * compliance burden.
 *
 * Amounts: HyperPay expects a decimal string. JOD is a 3-decimal currency,
 * so 12500 fils must be sent as "12.500", not "12.50".
 */
@Injectable()
export class HyperPayProvider implements IPaymentProvider {
  readonly name = PaymentProvider.HYPERPAY;
  readonly supportsRecurring = true;
  readonly requiresCustomerAction = true;

  private readonly logger = new Logger(HyperPayProvider.name);

  constructor(private readonly config: ConfigService) {}

  // ─────────────────────────────── Charge ───────────────────────────────────

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const params = new URLSearchParams({
      entityId: this.entityId,
      amount: this.toDecimal(request.amountFils),
      currency: request.currency,
      paymentType: 'DB', // debit (immediate capture)
      merchantTransactionId: request.referenceId,
      'customer.email': request.customer.email ?? `${request.customer.id}@customers.washywashy.jo`,
      'customer.phone': request.customer.phone,
      'billing.country': 'JO',
      descriptor: this.truncate(request.description, 60),
    });

    if (request.customer.name) {
      const [given, ...rest] = request.customer.name.trim().split(/\s+/);
      params.set('customer.givenName', given);
      if (rest.length) params.set('customer.surname', rest.join(' '));
    }

    // Ask HyperPay to register the card so we can bill the subscription later
    // without the customer being present.
    if (request.storeCard) {
      params.set('createRegistration', 'true');
      params.set('standingInstruction.mode', 'INITIAL');
      params.set('standingInstruction.type', 'RECURRING');
      params.set('standingInstruction.source', 'CIT'); // customer-initiated
    }

    if (request.returnUrl) params.set('shopperResultUrl', request.returnUrl);

    for (const [k, v] of Object.entries(request.metadata ?? {})) {
      params.set(`customParameters[${k}]`, v);
    }

    try {
      const data = await this.post('/v1/checkouts', params);

      // HyperPay result codes: 000.200.* = pending, 000.000.* / 000.100.1* = success.
      const code: string = data.result?.code ?? '';
      if (!this.isPending(code) && !this.isSuccess(code)) {
        return {
          success: false,
          status: 'FAILED',
          failureCode: code,
          failureMessage: data.result?.description ?? 'Checkout could not be created',
          raw: data,
        };
      }

      return {
        success: true,
        status: 'PENDING_3DS',
        checkoutId: data.id,
        providerOrderId: data.id,
        // The SDK uses checkoutId; this URL is the web fallback.
        redirectUrl: `${this.baseUrl}/v1/paymentWidgets.js?checkoutId=${data.id}`,
        raw: data,
      };
    } catch (err) {
      this.logger.error(`HyperPay checkout failed: ${(err as Error).message}`);
      return {
        success: false,
        status: 'FAILED',
        failureCode: 'GATEWAY_UNREACHABLE',
        failureMessage: 'The payment gateway could not be reached. Please try again.',
      };
    }
  }

  /**
   * Off-session recurring charge against a stored registration token.
   * Used by the subscription renewal job at 05:00 when nobody is awake.
   */
  async chargeStoredToken(
    request: ChargeRequest & { savedTokenRef: string },
  ): Promise<ChargeResult> {
    const params = new URLSearchParams({
      entityId: this.entityId,
      amount: this.toDecimal(request.amountFils),
      currency: request.currency,
      paymentType: 'DB',
      merchantTransactionId: request.referenceId,
      'standingInstruction.mode': 'REPEATED',
      'standingInstruction.type': 'RECURRING',
      'standingInstruction.source': 'MIT', // merchant-initiated
      recurringType: 'REPEATED',
    });

    try {
      const data = await this.post(`/v1/registrations/${request.savedTokenRef}/payments`, params);
      const code: string = data.result?.code ?? '';

      if (!this.isSuccess(code)) {
        return {
          success: false,
          status: 'FAILED',
          providerRef: data.id,
          failureCode: code,
          failureMessage: this.humanise(code, data.result?.description),
          raw: data,
        };
      }

      return {
        success: true,
        status: 'CAPTURED',
        providerRef: data.id,
        cardLast4: data.card?.last4Digits,
        cardBrand: data.paymentBrand,
        tokenRef: request.savedTokenRef,
        is3dsVerified: true,
        raw: data,
      };
    } catch (err) {
      this.logger.error(`HyperPay recurring charge failed: ${(err as Error).message}`);
      return {
        success: false,
        status: 'FAILED',
        failureCode: 'GATEWAY_UNREACHABLE',
        failureMessage: 'The payment gateway could not be reached.',
      };
    }
  }

  /** Poll a checkout's final status — called on the app's return leg. */
  async getPaymentStatus(checkoutId: string): Promise<ChargeResult> {
    try {
      const url = `${this.baseUrl}/v1/checkouts/${checkoutId}/payment?entityId=${encodeURIComponent(this.entityId)}`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${this.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json()) as any;
      const code: string = data.result?.code ?? '';

      if (!this.isSuccess(code)) {
        return {
          success: false,
          status: this.isPending(code) ? 'PENDING_3DS' : 'FAILED',
          providerRef: data.id,
          failureCode: code,
          failureMessage: this.humanise(code, data.result?.description),
          raw: data,
        };
      }

      return {
        success: true,
        status: 'CAPTURED',
        providerRef: data.id,
        providerOrderId: checkoutId,
        cardLast4: data.card?.last4Digits,
        cardBrand: data.paymentBrand,
        tokenRef: data.registrationId,
        is3dsVerified: data.threeDSecure?.eci !== undefined,
        raw: data,
      };
    } catch (err) {
      return {
        success: false,
        status: 'FAILED',
        failureCode: 'STATUS_CHECK_FAILED',
        failureMessage: (err as Error).message,
      };
    }
  }

  // ─────────────────────────────── Refund ───────────────────────────────────

  async refund(request: RefundRequest): Promise<RefundResult> {
    const params = new URLSearchParams({
      entityId: this.entityId,
      amount: this.toDecimal(request.amountFils),
      currency: request.currency,
      paymentType: 'RF',
    });

    try {
      const data = await this.post(`/v1/payments/${request.providerRef}`, params);
      const code: string = data.result?.code ?? '';

      if (!this.isSuccess(code)) {
        return {
          success: false,
          failureCode: code,
          failureMessage: data.result?.description,
          raw: data,
        };
      }
      return { success: true, providerRefundRef: data.id, raw: data };
    } catch (err) {
      return {
        success: false,
        failureCode: 'GATEWAY_UNREACHABLE',
        failureMessage: (err as Error).message,
      };
    }
  }

  // ────────────────────────────── Webhooks ──────────────────────────────────

  /**
   * HyperPay signs webhooks by AES-encrypting the body and sending the IV and
   * auth tag as hex headers. An unverified webhook is an attacker asserting a
   * payment succeeded, so anything that fails to decrypt is rejected outright.
   */
  verifyWebhook(rawBody: Buffer | string, headers: Record<string, string>): WebhookVerification {
    const secretHex = this.config.get<string>('HYPERPAY_WEBHOOK_SECRET');
    const ivHex = headers['x-initialization-vector'];
    const tagHex = headers['x-authentication-tag'];

    if (!secretHex || !ivHex || !tagHex) {
      return { valid: false, externalId: '', eventType: 'unknown', raw: null };
    }

    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        Buffer.from(secretHex, 'hex'),
        Buffer.from(ivHex, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

      const payload = Buffer.concat([
        decipher.update(Buffer.from(rawBody.toString(), 'hex')),
        decipher.final(),
      ]).toString('utf8');

      const event = JSON.parse(payload);
      const code: string = event.payload?.result?.code ?? '';

      return {
        valid: true,
        externalId: event.payload?.id ?? event.id,
        eventType: event.type ?? 'PAYMENT',
        referenceId: event.payload?.merchantTransactionId,
        status: this.mapWebhookStatus(event.type, code),
        amountFils: event.payload?.amount ? this.fromDecimal(event.payload.amount) : undefined,
        providerRef: event.payload?.id,
        raw: event,
      };
    } catch (err) {
      this.logger.warn(`HyperPay webhook verification failed: ${(err as Error).message}`);
      return { valid: false, externalId: '', eventType: 'unknown', raw: null };
    }
  }

  private mapWebhookStatus(
    type: string,
    code: string,
  ): WebhookVerification['status'] {
    if (type === 'PAYMENT' && this.isSuccess(code)) return 'CAPTURED';
    if (type === 'REFUND') return 'REFUNDED';
    if (type === 'CHARGEBACK') return 'CHARGEBACK';
    return 'FAILED';
  }

  // ─────────────────────────────── Helpers ──────────────────────────────────

  private async post(path: string, params: URLSearchParams): Promise<any> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: AbortSignal.timeout(20_000),
    });

    const data = await res.json();
    if (!res.ok && !data?.result) {
      throw new Error(`HyperPay ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
    }
    return data;
  }

  /** 12500 fils → "12.500". JOD has three decimal places, not two. */
  private toDecimal(fils: number): string {
    return (fils / 1000).toFixed(3);
  }

  private fromDecimal(amount: string): number {
    return Math.round(parseFloat(amount) * 1000);
  }

  private isSuccess(code: string): boolean {
    return /^(000\.000\.|000\.100\.1|000\.[36]|000\.400\.0[^3]|000\.400\.100)/.test(code);
  }

  private isPending(code: string): boolean {
    return /^(000\.200|800\.400\.5|100\.400\.500)/.test(code);
  }

  /** Turn a gateway code into something a customer can act on. */
  private humanise(code: string, fallback?: string): string {
    if (/^800\.100\.1[57]/.test(code)) return 'Your card was declined by the bank.';
    if (/^800\.100\.16/.test(code)) return 'Insufficient funds.';
    if (/^100\.100\.[36]/.test(code)) return 'The card details were rejected. Check the expiry date.';
    if (/^800\.100\.19/.test(code)) return 'This card does not allow online payments. Contact your bank.';
    if (/^000\.400\.1/.test(code)) return 'The payment could not be verified. Please try again.';
    return fallback ?? 'The payment could not be completed.';
  }

  private truncate(value: string, max: number): string {
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  }

  private get baseUrl(): string {
    return this.config.getOrThrow<string>('HYPERPAY_BASE_URL');
  }
  private get entityId(): string {
    return this.config.getOrThrow<string>('HYPERPAY_ENTITY_ID');
  }
  private get accessToken(): string {
    return this.config.getOrThrow<string>('HYPERPAY_ACCESS_TOKEN');
  }
}
