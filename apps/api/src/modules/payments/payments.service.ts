import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  Subscription,
  SubscriptionPlan,
} from '@prisma/client';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../infra/prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { HyperPayProvider } from './providers/hyperpay.provider';
import { WalletProvider } from './providers/wallet.provider';
import { CashProvider } from './providers/cash.provider';
import { ZainCashProvider } from './providers/zaincash.provider';
import { IPaymentProvider } from './providers/payment-provider.interface';
import { CheckoutDto } from './dto/payment.dto';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly providers = new Map<PaymentProvider, IPaymentProvider>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly bookings: BookingsService,
    hyperpay: HyperPayProvider,
    wallet: WalletProvider,
    cash: CashProvider,
    zaincash: ZainCashProvider,
  ) {
    for (const provider of [hyperpay, wallet, cash, zaincash]) {
      this.providers.set(provider.name, provider);
    }
  }

  private provider(name: PaymentProvider): IPaymentProvider {
    const impl = this.providers.get(name);
    if (!impl) {
      throw new BadRequestException({
        code: 'PROVIDER_UNAVAILABLE',
        message: 'That payment method is not available.',
      });
    }
    return impl;
  }

  // ────────────────────────────── Checkout ──────────────────────────────────

  /**
   * Pay for a booking or activate a subscription.
   *
   * The amount is always re-read from the database — a client that sends its
   * own total is ignored entirely. The Payment row is created BEFORE the
   * gateway call so an interrupted response still leaves a record we can
   * reconcile against the gateway later.
   */
  async checkout(userId: string, dto: CheckoutDto) {
    if (dto.provider === PaymentProvider.CASH && !this.config.get('ENABLE_CASH_PAYMENTS')) {
      throw new BadRequestException({
        code: 'CASH_DISABLED',
        message: 'Cash payment is not available right now.',
      });
    }

    const { amountFils, description, bookingId, subscriptionId } = await this.resolveTarget(
      userId,
      dto,
    );

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, phone: true, email: true, fullName: true },
    });

    const payment = await this.prisma.payment.create({
      data: {
        userId,
        bookingId,
        subscriptionId,
        provider: dto.provider,
        status: PaymentStatus.INITIATED,
        amountFils,
        currency: this.config.get<string>('DEFAULT_CURRENCY', 'JOD'),
        idempotencyKey: dto.idempotencyKey ?? `checkout:${bookingId ?? subscriptionId}:${randomUUID()}`,
      },
    });

    const provider = this.provider(dto.provider);

    const result = await provider.charge({
      amountFils,
      currency: payment.currency,
      referenceId: payment.id,
      description,
      customer: user,
      storeCard: dto.saveCard ?? Boolean(subscriptionId),
      returnUrl: `${this.config.get('PUBLIC_URL')}/api/v1/payments/return/${payment.id}`,
      metadata: { bookingId: bookingId ?? '', subscriptionId: subscriptionId ?? '' },
    });

    const status = this.mapStatus(result.status);

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status,
        providerRef: result.providerRef,
        providerOrderId: result.providerOrderId,
        cardLast4: result.cardLast4,
        cardBrand: result.cardBrand,
        is3dsVerified: result.is3dsVerified ?? false,
        failureCode: result.failureCode,
        failureMessage: result.failureMessage,
        authorizedAt: status === PaymentStatus.AUTHORIZED ? new Date() : null,
        capturedAt: status === PaymentStatus.CAPTURED ? new Date() : null,
      },
    });

    if (!result.success) {
      throw new BadRequestException({
        code: result.failureCode ?? 'PAYMENT_FAILED',
        message: result.failureMessage ?? 'The payment could not be completed.',
      });
    }

    // Settled instantly (wallet, cash authorisation) — confirm right away.
    if (status === PaymentStatus.CAPTURED || status === PaymentStatus.AUTHORIZED) {
      await this.onPaymentSettled(payment.id);
    } else if (bookingId) {
      // Awaiting 3-D Secure or a wallet approval in another app.
      await this.bookings.transition(bookingId, BookingStatus.PENDING_PAYMENT, { role: 'SYSTEM' }, {
        reason: 'Awaiting payment confirmation',
      });
    }

    return {
      paymentId: payment.id,
      status,
      requiresAction: status === PaymentStatus.INITIATED,
      checkoutId: result.checkoutId,
      redirectUrl: result.redirectUrl,
      amountFils,
      currency: payment.currency,
    };
  }

  /** Re-read the real amount from the database. Never trust the client. */
  private async resolveTarget(userId: string, dto: CheckoutDto) {
    if (dto.bookingId) {
      const booking = await this.prisma.booking.findFirst({
        where: { id: dto.bookingId, customerId: userId },
        include: { package: { select: { nameEn: true } } },
      });
      if (!booking) throw new NotFoundException('Booking not found');

      if (
        !([BookingStatus.DRAFT, BookingStatus.PENDING_PAYMENT] as BookingStatus[]).includes(
          booking.status,
        )
      ) {
        throw new BadRequestException({
          code: 'ALREADY_PAID',
          message: 'This booking has already been paid for.',
        });
      }
      return {
        amountFils: booking.totalFils,
        description: `Washy Washy — ${booking.package.nameEn} (${booking.reference})`,
        bookingId: booking.id,
        subscriptionId: undefined as string | undefined,
      };
    }

    if (dto.subscriptionId) {
      const subscription = await this.prisma.subscription.findFirst({
        where: { id: dto.subscriptionId, userId },
        include: { plan: true },
      });
      if (!subscription) throw new NotFoundException('Subscription not found');
      if (subscription.status === 'ACTIVE') {
        throw new BadRequestException({
          code: 'ALREADY_ACTIVE',
          message: 'This plan is already active.',
        });
      }
      // A wallet or cash tender cannot carry a recurring mandate.
      if (dto.provider === PaymentProvider.CASH) {
        throw new BadRequestException({
          code: 'CASH_NOT_FOR_SUBSCRIPTION',
          message: 'Monthly plans need a card or wallet, not cash.',
        });
      }
      return {
        amountFils: subscription.priceFilsLocked,
        description: `Washy Washy — ${subscription.plan.nameEn} monthly plan`,
        bookingId: undefined as string | undefined,
        subscriptionId: subscription.id,
      };
    }

    if (dto.topUpFils) {
      if (dto.topUpFils < 1_000 || dto.topUpFils > 500_000) {
        throw new BadRequestException({
          code: 'INVALID_TOPUP',
          message: 'Top up between 1.000 and 500.000 JD.',
        });
      }
      if (dto.provider === PaymentProvider.WALLET || dto.provider === PaymentProvider.CASH) {
        throw new BadRequestException({
          code: 'INVALID_TOPUP_METHOD',
          message: 'Top up with a card or mobile wallet.',
        });
      }
      return {
        amountFils: dto.topUpFils,
        description: 'Washy Washy wallet top-up',
        bookingId: undefined as string | undefined,
        subscriptionId: undefined as string | undefined,
      };
    }

    throw new BadRequestException('Provide bookingId, subscriptionId or topUpFils');
  }

  // ─────────────────────────── Settlement ───────────────────────────────────

  /**
   * The single place a successful payment takes effect.
   *
   * Called from three paths — instant settlement, the app's return leg, and
   * the gateway webhook — so it must be idempotent. It is: every branch checks
   * the current state before acting.
   */
  async onPaymentSettled(paymentId: string): Promise<void> {
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { booking: true, subscription: true },
    });

    if (payment.booking && payment.booking.status !== BookingStatus.SCHEDULED) {
      await this.bookings.transition(payment.booking.id, BookingStatus.SCHEDULED, { role: 'SYSTEM' }, {
        reason: `Payment settled via ${payment.provider}`,
        metadata: { paymentId },
      });
    }

    if (payment.subscription && payment.subscription.status !== 'ACTIVE') {
      this.logger.log(`Activating subscription ${payment.subscription.id} after payment ${paymentId}`);
      // Activating here rather than calling SubscriptionsService keeps the
      // payments module free of a circular dependency; slot generation is
      // picked up by BillingService.hydrateUpcomingSlots within the hour.
      await this.prisma.subscription.update({
        where: { id: payment.subscription.id },
        data: {
          status: 'ACTIVE',
          paymentProvider: payment.provider,
          providerTokenRef: payment.providerRef,
          cardLast4: payment.cardLast4,
          cardBrand: payment.cardBrand,
          failedChargeCount: 0,
        },
      });
      await this.subscriptionActivated$.next(payment.subscription.id);
    }

    // A standalone payment with no booking or subscription is a wallet top-up.
    if (!payment.bookingId && !payment.subscriptionId) {
      await this.creditTopUp(payment.id, payment.userId, payment.amountFils);
    }
  }

  /**
   * Fired when a subscription becomes ACTIVE. SubscriptionsModule subscribes
   * to this to generate the first batch of weekly slots immediately, instead
   * of the customer waiting for the hourly hydration sweep.
   */
  readonly subscriptionActivated$ = {
    handlers: [] as Array<(subscriptionId: string) => Promise<void>>,
    on(handler: (subscriptionId: string) => Promise<void>): void {
      this.handlers.push(handler);
    },
    async next(subscriptionId: string): Promise<void> {
      await Promise.allSettled(this.handlers.map((h) => h(subscriptionId)));
    },
  };

  private async creditTopUp(paymentId: string, userId: string, amountFils: number): Promise<void> {
    const wallet = await this.prisma.wallet.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });

    // Idempotency key derived from the payment, so a replayed webhook is a no-op.
    const key = `topup:${paymentId}`;
    const existing = await this.prisma.walletLedger.findUnique({ where: { idempotencyKey: key } });
    if (existing) return;

    await this.prisma.serializable(async (tx) => {
      const current = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
      const balanceAfter = current.balanceFils + amountFils;
      await tx.walletLedger.create({
        data: {
          walletId: wallet.id,
          direction: 'CREDIT',
          reason: 'TOPUP',
          amountFils,
          balanceAfterFils: balanceAfter,
          paymentId,
          idempotencyKey: key,
          description: 'Wallet top-up',
        },
      });
      await tx.wallet.update({
        where: { id: wallet.id },
        data: { balanceFils: balanceAfter, version: { increment: 1 } },
      });
    });
  }

  // ────────────────────── Return leg & status polling ───────────────────────

  /**
   * The customer came back from 3-D Secure. We ask the gateway what actually
   * happened rather than trusting the redirect — the redirect is attacker
   * controlled, the server-to-server status check is not.
   */
  async confirmFromReturn(paymentId: string) {
    const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });

    if (payment.status === PaymentStatus.CAPTURED) {
      return { status: payment.status, alreadySettled: true };
    }

    if (payment.provider === PaymentProvider.HYPERPAY && payment.providerOrderId) {
      const hyperpay = this.provider(PaymentProvider.HYPERPAY) as HyperPayProvider;
      const result = await hyperpay.getPaymentStatus(payment.providerOrderId);

      await this.prisma.payment.update({
        where: { id: paymentId },
        data: {
          status: this.mapStatus(result.status),
          providerRef: result.providerRef ?? payment.providerRef,
          cardLast4: result.cardLast4,
          cardBrand: result.cardBrand,
          is3dsVerified: result.is3dsVerified ?? false,
          failureCode: result.failureCode,
          failureMessage: result.failureMessage,
          capturedAt: result.success ? new Date() : null,
        },
      });

      if (result.success) {
        await this.onPaymentSettled(paymentId);
        return { status: PaymentStatus.CAPTURED, alreadySettled: false };
      }
      return {
        status: PaymentStatus.FAILED,
        alreadySettled: false,
        message: result.failureMessage,
      };
    }

    return { status: payment.status, alreadySettled: false };
  }

  // ──────────────────────── Recurring subscription ──────────────────────────

  /**
   * Off-session charge for a renewal.
   *
   * Falls back to the wallet when the card fails: a customer with credit in
   * the app should not lose their plan because their bank declined a 03:00
   * merchant-initiated transaction.
   */
  async chargeSubscription(
    subscription: Subscription & { plan: SubscriptionPlan },
  ): Promise<{ success: boolean; paymentId?: string; failureMessage?: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: subscription.userId },
      select: { id: true, phone: true, email: true, fullName: true },
    });

    const payment = await this.prisma.payment.create({
      data: {
        userId: subscription.userId,
        subscriptionId: subscription.id,
        provider: subscription.paymentProvider ?? PaymentProvider.HYPERPAY,
        status: PaymentStatus.INITIATED,
        amountFils: subscription.priceFilsLocked,
        currency: this.config.get<string>('DEFAULT_CURRENCY', 'JOD'),
        idempotencyKey: `sub:${subscription.id}:${subscription.currentPeriodEnd.toISOString()}`,
      },
    });

    const chargeArgs = {
      amountFils: subscription.priceFilsLocked,
      currency: payment.currency,
      referenceId: payment.id,
      description: `Washy Washy ${subscription.plan.nameEn} — monthly`,
      customer: user,
    };

    let result;
    const provider = this.provider(subscription.paymentProvider ?? PaymentProvider.HYPERPAY);

    if (subscription.providerTokenRef && provider.supportsRecurring && provider.chargeStoredToken) {
      result = await provider.chargeStoredToken({
        ...chargeArgs,
        savedTokenRef: subscription.providerTokenRef,
      });
    } else {
      // No usable mandate — try the wallet before giving up.
      result = await this.provider(PaymentProvider.WALLET).charge(chargeArgs);
    }

    if (!result.success && provider.name !== PaymentProvider.WALLET) {
      this.logger.warn(
        `Card charge failed for subscription ${subscription.id} — trying wallet balance`,
      );
      const walletResult = await this.provider(PaymentProvider.WALLET).charge(chargeArgs);
      if (walletResult.success) result = walletResult;
    }

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: this.mapStatus(result.status),
        providerRef: result.providerRef,
        failureCode: result.failureCode,
        failureMessage: result.failureMessage,
        capturedAt: result.success ? new Date() : null,
      },
    });

    return result.success
      ? { success: true, paymentId: payment.id }
      : { success: false, failureMessage: result.failureMessage };
  }

  // ────────────────────────────── Webhooks ──────────────────────────────────

  /**
   * Webhook ingestion.
   *
   * Three rules, all non-negotiable:
   *   1. Verify the signature before reading a single field.
   *   2. Persist the raw event and dedupe on (provider, externalId).
   *   3. Return 200 for a duplicate — retrying forever helps nobody.
   */
  async handleWebhook(
    providerName: PaymentProvider,
    rawBody: Buffer | string,
    headers: Record<string, string>,
  ): Promise<{ received: boolean; duplicate?: boolean }> {
    const provider = this.provider(providerName);
    const verification = provider.verifyWebhook(rawBody, headers);

    if (!verification.valid) {
      this.logger.error(`Rejected an unverified ${providerName} webhook`);
      throw new BadRequestException({ code: 'INVALID_SIGNATURE', message: 'Signature check failed' });
    }

    try {
      await this.prisma.webhookEvent.create({
        data: {
          provider: providerName,
          externalId: verification.externalId,
          payload: verification.raw as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError)?.code === 'P2002') {
        return { received: true, duplicate: true };
      }
      throw err;
    }

    if (!verification.referenceId) {
      this.logger.warn(`${providerName} webhook ${verification.externalId} carried no reference`);
      return { received: true };
    }

    const payment = await this.prisma.payment.findUnique({
      where: { id: verification.referenceId },
    });
    if (!payment) {
      this.logger.warn(`Webhook referenced unknown payment ${verification.referenceId}`);
      return { received: true };
    }

    // Guard against a gateway reporting an amount we never asked for.
    if (verification.amountFils && verification.amountFils !== payment.amountFils) {
      this.logger.error(
        `Amount mismatch on payment ${payment.id}: expected ${payment.amountFils}, gateway said ${verification.amountFils}`,
      );
      throw new BadRequestException({ code: 'AMOUNT_MISMATCH', message: 'Amount mismatch' });
    }

    switch (verification.status) {
      case 'CAPTURED':
        if (payment.status !== PaymentStatus.CAPTURED) {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: PaymentStatus.CAPTURED, capturedAt: new Date() },
          });
          await this.onPaymentSettled(payment.id);
        }
        break;

      case 'FAILED':
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.FAILED },
        });
        break;

      case 'REFUNDED':
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.REFUNDED, refundedAt: new Date() },
        });
        break;

      case 'CHARGEBACK':
        this.logger.error(`CHARGEBACK on payment ${payment.id} — freezing the customer's wallet`);
        await this.prisma.$transaction([
          this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: PaymentStatus.CHARGEBACK },
          }),
          this.prisma.wallet.updateMany({
            where: { userId: payment.userId },
            data: { isFrozen: true },
          }),
        ]);
        break;

      default:
        break;
    }

    await this.prisma.webhookEvent.updateMany({
      where: { provider: providerName, externalId: verification.externalId },
      data: { processedAt: new Date() },
    });

    return { received: true };
  }

  // ─────────────────────────────── Helpers ──────────────────────────────────

  private mapStatus(status: string): PaymentStatus {
    switch (status) {
      case 'CAPTURED':
        return PaymentStatus.CAPTURED;
      case 'AUTHORIZED':
        return PaymentStatus.AUTHORIZED;
      case 'FAILED':
        return PaymentStatus.FAILED;
      default:
        return PaymentStatus.INITIATED;
    }
  }

  /** Payment methods the app should offer, given current config. */
  availableMethods(): Array<{ provider: PaymentProvider; labelEn: string; labelAr: string; recurring: boolean }> {
    const methods: Array<{
      provider: PaymentProvider;
      labelEn: string;
      labelAr: string;
      recurring: boolean;
    }> = [
      { provider: PaymentProvider.HYPERPAY, labelEn: 'Card / Apple Pay', labelAr: 'بطاقة / Apple Pay', recurring: true },
      { provider: PaymentProvider.WALLET, labelEn: 'Washy Washy Wallet', labelAr: 'محفظة Washy Washy', recurring: true },
      { provider: PaymentProvider.ZAIN_CASH, labelEn: 'Zain Cash', labelAr: 'زين كاش', recurring: false },
    ];
    if (this.config.get('ENABLE_CASH_PAYMENTS')) {
      methods.push({
        provider: PaymentProvider.CASH,
        labelEn: 'Cash on completion',
        labelAr: 'نقداً عند الانتهاء',
        recurring: false,
      });
    }
    return methods;
  }
}
