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
import { WalletService } from '../../wallet/wallet.service';

/**
 * The in-app wallet, exposed as a payment provider.
 *
 * Modelling internal balance as "just another provider" keeps the checkout
 * flow uniform: the caller does not branch on tender type, and mixed flows
 * (part wallet, part card) become a matter of two charges rather than a
 * special case threaded through the booking service.
 *
 * The wallet is a closed-loop store of value, not a payment instrument — it is
 * funded by card top-ups, refunds and promotional credit, and cannot be cashed
 * out. That distinction matters for CBJ e-money rules.
 */
@Injectable()
export class WalletProvider implements IPaymentProvider {
  readonly name = PaymentProvider.WALLET;
  readonly supportsRecurring = true;
  readonly requiresCustomerAction = false;

  constructor(private readonly wallet: WalletService) {}

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const result = await this.wallet.debit({
      userId: request.customer.id,
      amountFils: request.amountFils,
      reason: 'BOOKING_PAYMENT',
      // The Payment id doubles as the ledger idempotency key, so a retried
      // checkout can never debit the balance twice.
      idempotencyKey: `pay:${request.referenceId}`,
      description: request.description,
    });

    if (!result.ok) {
      return {
        success: false,
        status: 'FAILED',
        failureCode: result.code,
        failureMessage:
          result.code === 'INSUFFICIENT_FUNDS'
            ? `Your wallet balance is ${(result.balanceFils / 1000).toFixed(3)} JD. Top up or pay by card.`
            : 'The wallet payment could not be completed.',
      };
    }

    return {
      success: true,
      status: 'CAPTURED',
      providerRef: result.ledgerId,
      is3dsVerified: false,
    };
  }

  async chargeStoredToken(request: ChargeRequest & { savedTokenRef: string }): Promise<ChargeResult> {
    // A wallet has no token; recurring simply debits the balance.
    return this.charge(request);
  }

  async refund(request: RefundRequest): Promise<RefundResult> {
    const result = await this.wallet.creditByLedgerRef({
      ledgerId: request.providerRef,
      amountFils: request.amountFils,
      reason: 'BOOKING_REFUND',
      idempotencyKey: `refund:${request.referenceId}`,
      description: request.reason,
    });

    return result.ok
      ? { success: true, providerRefundRef: result.ledgerId }
      : { success: false, failureCode: result.code, failureMessage: 'Refund to wallet failed.' };
  }

  /** The wallet is internal — it never receives webhooks. */
  verifyWebhook(): WebhookVerification {
    return { valid: false, externalId: '', eventType: 'unsupported', raw: null };
  }
}
