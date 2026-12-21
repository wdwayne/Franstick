import { checkoutExpiry, effectiveQuoteStatus, quoteExpiry } from '@sticker/shared';
import type { QuoteDto } from '@sticker/shared';
import type { AppContext } from '../../context';
import { lockRows } from '../../db';
import type { Tx } from '../../db';
import type { Quote } from '../../generated/prisma/client';
import { AppError, notFound } from '../../utils/errors';

export function toQuoteDto(q: Quote, now: Date, inCart = false): QuoteDto {
  return {
    id: q.id,
    requestId: q.requestId,
    amountJmd: q.amountJmd,
    status: effectiveQuoteStatus(q, now),
    issuedAt: q.issuedAt.toISOString(),
    expiresAt: q.expiresAt.toISOString(),
    decisionAt: q.decisionAt?.toISOString() ?? null,
    acceptedCheckoutExpiresAt: q.acceptedCheckoutExpiresAt?.toISOString() ?? null,
    inCart,
  };
}

/** Maps a quote's effective state to the right purchase-blocking error (used by cart + checkout). */
export function quoteBlockingError(status: string): AppError | null {
  if (status === 'ACCEPTED') return null;
  if (status === 'EXPIRED') return new AppError(409, 'QUOTE_EXPIRED', 'This quote (or its checkout window) has expired');
  if (status === 'PURCHASED') return new AppError(409, 'QUOTE_ALREADY_PURCHASED', 'This quote has already been purchased');
  return new AppError(409, 'QUOTE_NOT_ACCEPTABLE', 'This quote is not in a state that can be purchased');
}

/**
 * Persist lazily-evaluated expiry (TD §5.4). Correctness never depends on this running - every action re-evaluates
 * expiry itself - but it keeps stored status honest, frees the one-active-quote slot, and clears dead cart rows.
 */
export async function settleExpiredQuotes(tx: Tx, now: Date, requestId?: string) {
  const scope = requestId ? { requestId } : {};
  const expired = await tx.quote.findMany({
    where: {
      ...scope,
      OR: [
        { status: 'ISSUED', expiresAt: { lte: now } },
        { status: 'ACCEPTED', acceptedCheckoutExpiresAt: { lte: now } },
      ],
    },
    select: { id: true, requestId: true },
  });
  if (expired.length === 0) return 0;
  const ids = expired.map((q) => q.id);
  await tx.quote.updateMany({ where: { id: { in: ids } }, data: { status: 'EXPIRED' } });
  await tx.cartItem.deleteMany({ where: { quoteId: { in: ids } } });
  await tx.customRequest.updateMany({
    where: { id: { in: expired.map((q) => q.requestId) }, status: { in: ['QUOTE_ISSUED', 'QUOTE_ACCEPTED'] } },
    data: { status: 'QUOTE_EXPIRED' },
  });
  return ids.length;
}

export async function expireQuotesJob(ctx: AppContext) {
  return ctx.prisma.$transaction((tx) => settleExpiredQuotes(tx, ctx.clock.now()));
}

async function loadOwned(ctx: AppContext, quoteId: string, userId: string) {
  const q = await ctx.prisma.quote.findUnique({ where: { id: quoteId }, include: { request: true } });
  if (!q || q.request.userId !== userId) throw notFound('Quote'); // non-disclosing 404 (AT-04 style)
  return q;
}

/** CUS-08/09/10: accept an issued, unexpired quote. Starts the separate seven-day checkout window; creates NO order. */
export async function acceptQuote(ctx: AppContext, userId: string, quoteId: string) {
  await loadOwned(ctx, quoteId, userId);
  const now = ctx.clock.now();
  const result = await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Quote', [quoteId]);
    const q = await tx.quote.findUniqueOrThrow({ where: { id: quoteId } });
    const eff = effectiveQuoteStatus(q, now);
    if (eff === 'EXPIRED') return { error: new AppError(409, 'QUOTE_EXPIRED', 'This quote has expired and can no longer be accepted') };
    if (eff !== 'ISSUED') return { error: new AppError(409, 'QUOTE_NOT_ACCEPTABLE', 'This quote can no longer be accepted') };
    const updated = await tx.quote.update({
      where: { id: quoteId },
      data: { status: 'ACCEPTED', decisionAt: now, acceptedCheckoutExpiresAt: checkoutExpiry(now) },
    });
    await tx.customRequest.update({ where: { id: q.requestId }, data: { status: 'QUOTE_ACCEPTED' } });
    const mailId = ctx.env.ADMIN_NOTIFY_EMAIL
      ? await ctx.mail.enqueue(tx, {
          template: 'QUOTE_DECISION_ADMIN',
          recipient: ctx.env.ADMIN_NOTIFY_EMAIL,
          quoteId,
          payload: { quoteId, decision: 'ACCEPTED' },
        })
      : undefined;
    return { quote: updated, mailId };
  });
  if ('error' in result) {
    await ctx.prisma.$transaction((tx) => settleExpiredQuotes(tx, now)); // persist the expiry we just observed
    throw result.error;
  }
  ctx.mail.dispatch(result.mailId);
  return toQuoteDto(result.quote, now);
}

export async function declineQuote(ctx: AppContext, userId: string, quoteId: string) {
  await loadOwned(ctx, quoteId, userId);
  const now = ctx.clock.now();
  const result = await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Quote', [quoteId]);
    const q = await tx.quote.findUniqueOrThrow({ where: { id: quoteId } });
    const eff = effectiveQuoteStatus(q, now);
    if (eff === 'EXPIRED') return { error: new AppError(409, 'QUOTE_EXPIRED', 'This quote has already expired') };
    if (eff !== 'ISSUED') return { error: new AppError(409, 'QUOTE_NOT_ACCEPTABLE', 'This quote can no longer be declined') };
    const updated = await tx.quote.update({ where: { id: quoteId }, data: { status: 'DECLINED', decisionAt: now } });
    await tx.customRequest.update({ where: { id: q.requestId }, data: { status: 'QUOTE_DECLINED' } });
    const mailId = ctx.env.ADMIN_NOTIFY_EMAIL
      ? await ctx.mail.enqueue(tx, {
          template: 'QUOTE_DECISION_ADMIN',
          recipient: ctx.env.ADMIN_NOTIFY_EMAIL,
          quoteId,
          payload: { quoteId, decision: 'DECLINED' },
        })
      : undefined;
    return { quote: updated, mailId };
  });
  if ('error' in result) {
    await ctx.prisma.$transaction((tx) => settleExpiredQuotes(tx, now));
    throw result.error;
  }
  ctx.mail.dispatch(result.mailId);
  return toQuoteDto(result.quote, now);
}

const ISSUABLE_FROM = ['UNDER_REVIEW', 'QUOTE_DECLINED', 'QUOTE_EXPIRED'] as const;

/** CUS-06/07/14/15, BR-06. Quotes are immutable; a "correction" is always a NEW quote on a request with no live one. */
export async function issueQuote(ctx: AppContext, adminId: string, requestId: string, amountJmd: number) {
  const now = ctx.clock.now();
  const out = await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'CustomRequest', [requestId]);
    const req = await tx.customRequest.findUnique({ where: { id: requestId }, include: { user: true } });
    if (!req) throw notFound('Custom request');
    await settleExpiredQuotes(tx, now, requestId);
    const fresh = await tx.customRequest.findUniqueOrThrow({ where: { id: requestId } });
    const live = await tx.quote.findFirst({ where: { requestId, status: { in: ['ISSUED', 'ACCEPTED'] } } });
    if (live) {
      throw new AppError(
        409,
        'ACTIVE_QUOTE_EXISTS',
        live.status === 'ACCEPTED'
          ? 'The customer has accepted a quote and its checkout window is still open; it cannot be replaced yet.'
          : 'This request already has an active quote. Withdraw it first if it needs correcting.',
      );
    }
    if (!(ISSUABLE_FROM as readonly string[]).includes(fresh.status)) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', `A quote cannot be issued while the request is ${fresh.status}`);
    }
    const quote = await tx.quote.create({ data: { requestId, issuerId: adminId, amountJmd, status: 'ISSUED', issuedAt: now, expiresAt: quoteExpiry(now) } });
    await tx.customRequest.update({ where: { id: requestId }, data: { status: 'QUOTE_ISSUED' } });
    const mailId = await ctx.mail.enqueue(tx, {
      template: 'QUOTE_ISSUED',
      recipient: req.user.email,
      userId: req.userId,
      requestId,
      quoteId: quote.id,
      payload: { quoteId: quote.id },
    });
    return { quote, mailId };
  });
  ctx.mail.dispatch(out.mailId);
  return toQuoteDto(out.quote, now);
}

/** CUS-07: withdraw a quote the customer has not accepted (e.g. a pricing typo) so a corrected one can be issued. */
export async function withdrawQuote(ctx: AppContext, quoteId: string) {
  const now = ctx.clock.now();
  return ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Quote', [quoteId]);
    const q = await tx.quote.findUnique({ where: { id: quoteId } });
    if (!q) throw notFound('Quote');
    const eff = effectiveQuoteStatus(q, now);
    if (eff === 'ACCEPTED') throw new AppError(409, 'ACTIVE_QUOTE_EXISTS', 'An accepted quote cannot be withdrawn while its checkout window is open');
    if (eff !== 'ISSUED') throw new AppError(409, 'QUOTE_NOT_ACCEPTABLE', 'Only an issued quote can be withdrawn');
    const updated = await tx.quote.update({ where: { id: quoteId }, data: { status: 'SUPERSEDED' } });
    await tx.customRequest.update({ where: { id: q.requestId }, data: { status: 'UNDER_REVIEW' } });
    return toQuoteDto(updated, now);
  });
}
