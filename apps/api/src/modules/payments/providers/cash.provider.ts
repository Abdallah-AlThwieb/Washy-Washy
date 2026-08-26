import { Injectable } from '@nestjs/common';
import { PaymentProvider } from '@prisma/client';

import {
  ChargeRequest,
  ChargeResult,
  IPaymentProvider,
  RefundRequest,
  RefundResult,
  WebhookVerification,
} from './payment-provider.interface';

/**
 * Cash on delivery.
 *
 * Not a nicety in Jordan — a large share of the market still prefers cash, and
 * refusing it would cut real demand. But cash carries risks a card does not:
 *
 *   • No pre-authorisation, so a no-show costs us the whole trip.
 *   • The cleaner is carrying money at 3 AM.
 *   • It cannot be refunded through the app.
 *
 * So: cash bookings are AUTHORIZED at checkout and only CAPTURED when the
 * cleaner confirms collection on completion, refunds go to the wallet rather
 * than back as cash, and ops can disable cash entirely per zone or globally
 * via ENABLE_CASH_PAYMENTS.
 */
@Injectable()
export class CashProvider implements IPaymentProvider {
  readonly name = PaymentProvider.CASH;
  readonly supportsRecurring = false;
  readonly requiresCustomerAction = false;

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    // No money moves yet — the booking is confirmed on the promise to pay.
    return {
      success: true,
      status: 'AUTHORIZED',
      providerRef: `cash:${request.referenceId}`,
      failureMessage: undefined,
    };
  }

  /**
   * A cash refund cannot be pushed back through the app. The caller credits
   * the customer's wallet instead; this method exists so the interface holds.
   */
  async refund(_request: RefundRequest): Promise<RefundResult> {
    return {
      success: false,
      failureCode: 'CASH_NOT_REFUNDABLE',
      failureMessage: 'Cash payments are refunded as wallet credit, not returned as cash.',
    };
  }

  verifyWebhook(): WebhookVerification {
    return { valid: false, externalId: '', eventType: 'unsupported', raw: null };
  }
}
