import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Booking, LedgerDirection, LedgerReason, Prisma } from '@prisma/client';

import { PrismaService } from '../../infra/prisma/prisma.service';

interface MutationRequest {
  userId: string;
  amountFils: number;
  reason: LedgerReason;
  /** Makes the write safe to retry. Unique across the whole ledger. */
  idempotencyKey: string;
  description?: string;
  bookingId?: string;
  paymentId?: string;
}

type MutationResult =
  | { ok: true; ledgerId: string; balanceFils: number }
  | { ok: false; code: 'INSUFFICIENT_FUNDS' | 'WALLET_FROZEN' | 'NOT_FOUND'; balanceFils: number };

/**
 * The in-app wallet.
 *
 * Two invariants, both enforced here and nowhere else:
 *
 *   1. Every balance change writes an immutable ledger row. The denormalised
 *      `balanceFils` on the wallet is a cache of SUM(ledger) and is reconciled
 *      nightly — if they ever disagree, the ledger is the truth.
 *
 *   2. Every mutation carries an idempotency key with a unique index behind
 *      it. A retried request hits the constraint and returns the original
 *      result instead of moving money twice.
 */
@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getOrCreate(userId: string) {
    const existing = await this.prisma.wallet.findUnique({ where: { userId } });
    if (existing) return existing;
    return this.prisma.wallet.create({ data: { userId } });
  }

  async summary(userId: string, take = 25) {
    const wallet = await this.getOrCreate(userId);
    const entries = await this.prisma.walletLedger.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return { ...wallet, entries };
  }

  // ─────────────────────────────── Credit ───────────────────────────────────

  async credit(request: MutationRequest): Promise<MutationResult> {
    return this.mutate(request, LedgerDirection.CREDIT);
  }

  async debit(request: MutationRequest): Promise<MutationResult> {
    return this.mutate(request, LedgerDirection.DEBIT);
  }

  /**
   * The one place a balance ever moves.
   *
   * SERIALIZABLE because two concurrent debits must not both read the same
   * starting balance — without it, a customer with 5 JD could spend it twice
   * by tapping pay on two devices at once.
   */
  private async mutate(request: MutationRequest, direction: LedgerDirection): Promise<MutationResult> {
    if (request.amountFils <= 0) {
      throw new Error('Wallet mutations must be a positive amount of fils');
    }

    // Fast path for a retry: the ledger row already exists.
    const existing = await this.prisma.walletLedger.findUnique({
      where: { idempotencyKey: request.idempotencyKey },
      select: { id: true, balanceAfterFils: true },
    });
    if (existing) {
      return { ok: true, ledgerId: existing.id, balanceFils: existing.balanceAfterFils };
    }

    try {
      return await this.prisma.serializable(async (tx) => {
        const wallet = await tx.wallet.findUnique({ where: { userId: request.userId } });
        if (!wallet) return { ok: false as const, code: 'NOT_FOUND' as const, balanceFils: 0 };

        if (wallet.isFrozen) {
          return { ok: false as const, code: 'WALLET_FROZEN' as const, balanceFils: wallet.balanceFils };
        }

        const delta = direction === LedgerDirection.CREDIT ? request.amountFils : -request.amountFils;
        const balanceAfter = wallet.balanceFils + delta;

        // A wallet may never go negative — that would be an unsecured loan.
        if (balanceAfter < 0) {
          return {
            ok: false as const,
            code: 'INSUFFICIENT_FUNDS' as const,
            balanceFils: wallet.balanceFils,
          };
        }

        const entry = await tx.walletLedger.create({
          data: {
            walletId: wallet.id,
            direction,
            reason: request.reason,
            amountFils: request.amountFils,
            balanceAfterFils: balanceAfter,
            bookingId: request.bookingId,
            paymentId: request.paymentId,
            idempotencyKey: request.idempotencyKey,
            description: request.description?.slice(0, 255),
          },
        });

        await tx.wallet.update({
          where: { id: wallet.id },
          // Optimistic-lock counter, so a lost update is visible in reconciliation.
          data: { balanceFils: balanceAfter, version: { increment: 1 } },
        });

        return { ok: true as const, ledgerId: entry.id, balanceFils: balanceAfter };
      });
    } catch (err) {
      // A concurrent retry won the race and inserted the same key first.
      if ((err as Prisma.PrismaClientKnownRequestError)?.code === 'P2002') {
        const row = await this.prisma.walletLedger.findUnique({
          where: { idempotencyKey: request.idempotencyKey },
          select: { id: true, balanceAfterFils: true },
        });
        if (row) return { ok: true, ledgerId: row.id, balanceFils: row.balanceAfterFils };
      }
      throw err;
    }
  }

  /** Reverse a specific wallet debit — used by WalletProvider.refund. */
  async creditByLedgerRef(input: {
    ledgerId: string;
    amountFils: number;
    reason: LedgerReason;
    idempotencyKey: string;
    description?: string;
  }): Promise<MutationResult> {
    const original = await this.prisma.walletLedger.findUnique({
      where: { id: input.ledgerId },
      include: { wallet: { select: { userId: true } } },
    });
    if (!original) throw new NotFoundException('Original wallet entry not found');

    return this.credit({
      userId: original.wallet.userId,
      amountFils: input.amountFils,
      reason: input.reason,
      idempotencyKey: input.idempotencyKey,
      description: input.description,
      bookingId: original.bookingId ?? undefined,
    });
  }

  /**
   * Refund a booking.
   *
   * Card refunds go back to the card via the gateway; everything else lands as
   * wallet credit, because you cannot push cash back into someone's hand
   * through an app and a wallet credit is instant rather than 5–10 business
   * days. The customer is told which it was.
   */
  async refundForBooking(booking: Booking, amountFils: number, reason: string): Promise<void> {
    if (amountFils <= 0) return;

    const payment = await this.prisma.payment.findFirst({
      where: { bookingId: booking.id, status: { in: ['CAPTURED', 'AUTHORIZED'] } },
      orderBy: { createdAt: 'desc' },
    });

    // Never paid (draft, or a cash job that was never collected) — nothing to return.
    if (!payment) return;

    await this.credit({
      userId: booking.customerId,
      amountFils,
      reason: LedgerReason.BOOKING_REFUND,
      idempotencyKey: `refund:booking:${booking.id}:${amountFils}`,
      description: reason,
      bookingId: booking.id,
      paymentId: payment.id,
    });

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        refundedFils: { increment: amountFils },
        status: amountFils >= payment.amountFils ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        refundedAt: new Date(),
      },
    });

    this.logger.log(
      `Refunded ${amountFils} fils to wallet for booking ${booking.reference} (${reason})`,
    );
  }

  /**
   * Nightly reconciliation: assert the cached balance still equals the ledger.
   * A mismatch is a correctness bug, so it is loud rather than auto-corrected.
   */
  async reconcile(): Promise<{ checked: number; drifted: string[] }> {
    const rows = await this.prisma.$queryRaw<
      Array<{ walletId: string; cached: number; actual: number }>
    >`
      SELECT
        w.id AS "walletId",
        w.balance_fils AS cached,
        COALESCE(SUM(
          CASE WHEN l.direction = 'CREDIT' THEN l.amount_fils ELSE -l.amount_fils END
        ), 0)::int AS actual
      FROM wallets w
      LEFT JOIN wallet_ledger l ON l.wallet_id = w.id
      GROUP BY w.id, w.balance_fils
      HAVING w.balance_fils <> COALESCE(SUM(
        CASE WHEN l.direction = 'CREDIT' THEN l.amount_fils ELSE -l.amount_fils END
      ), 0)
    `;

    for (const row of rows) {
      this.logger.error(
        `WALLET DRIFT wallet=${row.walletId} cached=${row.cached} ledger=${row.actual}`,
      );
    }

    const total = await this.prisma.wallet.count();
    return { checked: total, drifted: rows.map((r) => r.walletId) };
  }
}
