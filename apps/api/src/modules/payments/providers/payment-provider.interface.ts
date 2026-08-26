import { PaymentProvider } from '@prisma/client';

/**
 * The contract every payment gateway must satisfy.
 *
 * Why an interface rather than calling a gateway SDK directly: the Jordanian
 * acquiring market is genuinely unsettled. A merchant may start on HyperPay,
 * add eFAWATEERcom for customers who prefer bill-payment, and later move card
 * processing to MEPS or Network International for better rates. Each of those
 * is one adapter, not a rewrite of the booking flow.
 *
 * IMPORTANT — Stripe is intentionally absent from the production set. Stripe
 * does not support Jordanian entities or JOD settlement; the Stripe adapter
 * exists only so local development and CI can run a realistic card flow.
 */

export interface ChargeRequest {
  /** Integer fils. */
  amountFils: number;
  currency: string;
  /** Our internal Payment id — echoed back on webhooks. */
  referenceId: string;
  description: string;
  customer: {
    id: string;
    phone: string;
    email?: string | null;
    name?: string | null;
  };
  /** Present when the customer chose a previously saved card. */
  savedTokenRef?: string | null;
  /** Ask the gateway to store the card for later recurring charges. */
  storeCard?: boolean;
  /** Where the gateway should send the customer after 3-D Secure. */
  returnUrl?: string;
  metadata?: Record<string, string>;
}

export interface ChargeResult {
  success: boolean;
  status: 'AUTHORIZED' | 'CAPTURED' | 'PENDING_3DS' | 'PENDING_CUSTOMER_ACTION' | 'FAILED';
  providerRef?: string;
  providerOrderId?: string;
  /** Populated when the customer must complete 3-D Secure or a wallet approval. */
  redirectUrl?: string;
  /**
   * Some gateways (HyperPay COPYandPAY) return a short-lived checkout id that
   * the mobile SDK consumes rather than a plain URL.
   */
  checkoutId?: string;
  cardLast4?: string;
  cardBrand?: string;
  tokenRef?: string;
  is3dsVerified?: boolean;
  failureCode?: string;
  failureMessage?: string;
  raw?: unknown;
}

export interface RefundRequest {
  providerRef: string;
  amountFils: number;
  currency: string;
  reason: string;
  referenceId: string;
}

export interface RefundResult {
  success: boolean;
  providerRefundRef?: string;
  failureCode?: string;
  failureMessage?: string;
  raw?: unknown;
}

export interface WebhookVerification {
  valid: boolean;
  /** Stable id used to dedupe replayed webhooks. */
  externalId: string;
  eventType: string;
  /** Our Payment id, extracted from the payload. */
  referenceId?: string;
  status?: 'AUTHORIZED' | 'CAPTURED' | 'FAILED' | 'REFUNDED' | 'CHARGEBACK';
  amountFils?: number;
  providerRef?: string;
  raw: unknown;
}

export interface IPaymentProvider {
  readonly name: PaymentProvider;

  /** True when this provider can charge without customer interaction. */
  readonly supportsRecurring: boolean;

  /** True when the customer must be redirected/act in another app. */
  readonly requiresCustomerAction: boolean;

  charge(request: ChargeRequest): Promise<ChargeResult>;

  /** Off-session charge using a stored token. Only when supportsRecurring. */
  chargeStoredToken?(request: ChargeRequest & { savedTokenRef: string }): Promise<ChargeResult>;

  refund(request: RefundRequest): Promise<RefundResult>;

  /**
   * Verify a webhook's authenticity. MUST reject on signature mismatch —
   * an unverified webhook is an attacker telling us a payment succeeded.
   */
  verifyWebhook(rawBody: Buffer | string, headers: Record<string, string>): WebhookVerification;
}

export const PAYMENT_PROVIDER_TOKEN = Symbol('PAYMENT_PROVIDERS');
