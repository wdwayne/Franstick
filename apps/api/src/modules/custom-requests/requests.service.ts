import { effectiveQuoteStatus } from '@sticker/shared';
import type { CustomRequestDto, RequestStatus } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../db';
import { lockRows } from '../../db';
import { AppError, notFound } from '../../utils/errors';
import { settleExpiredQuotes, toQuoteDto } from '../quotes/quotes.service';

export const requestInclude = {
  images: { orderBy: { createdAt: 'asc' } },
  quotes: { orderBy: { issuedAt: 'desc' }, include: { cartItem: { select: { id: true } } } },
  user: { select: { id: true, name: true, email: true, phone: true } },
} satisfies Prisma.CustomRequestInclude;
export type RequestRow = Prisma.CustomRequestGetPayload<{ include: typeof requestInclude }>;

export function toRequestDto(r: RequestRow, now: Date, admin: boolean): CustomRequestDto {
  const quotes = r.quotes.map((q) => toQuoteDto(q, now, !!q.cartItem));
  const activeQuote = quotes.find((q) => q.status === 'ISSUED' || q.status === 'ACCEPTED') ?? null;
  // Present an expired live quote as QUOTE_EXPIRED even if the background job hasn't persisted it yet.
  let status: RequestStatus = r.status;
  const latest = r.quotes[0];
  if ((status === 'QUOTE_ISSUED' || status === 'QUOTE_ACCEPTED') && latest && effectiveQuoteStatus(latest, now) === 'EXPIRED') status = 'QUOTE_EXPIRED';
  return {
    id: r.id,
    description: r.description,
    status,
    submittedAt: r.submittedAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    images: r.images.map((i) => ({ id: i.id, url: `/api/v1/custom-requests/${r.id}/images/${i.id}` })),
    quotes,
    activeQuote,
    ...(admin ? { customer: r.user } : {}),
  };
}

const T = {
  start_review: { from: ['SUBMITTED'], to: 'UNDER_REVIEW' },
  reject: { from: ['SUBMITTED', 'UNDER_REVIEW'], to: 'REJECTED' },
  reopen: { from: ['QUOTE_DECLINED', 'QUOTE_EXPIRED'], to: 'UNDER_REVIEW' },
} as const;

/** ADM-09 / CUS-05, CUS-15: admin review transitions. Uses the *effective* status so an expired quote can be reopened. */
export async function applyRequestAction(ctx: AppContext, requestId: string, action: keyof typeof T) {
  const now = ctx.clock.now();
  const out = await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'CustomRequest', [requestId]);
    const existing = await tx.customRequest.findUnique({ where: { id: requestId }, include: { user: true } });
    if (!existing) throw notFound('Custom request');
    await settleExpiredQuotes(tx, now, requestId);
    const req = await tx.customRequest.findUniqueOrThrow({ where: { id: requestId } });
    const rule = T[action];
    if (!(rule.from as readonly string[]).includes(req.status)) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot ${action.replace('_', ' ')} a request that is ${req.status}`, { from: req.status, action });
    }
    await tx.customRequest.update({ where: { id: requestId }, data: { status: rule.to } });
    const template = action === 'start_review' ? 'REQUEST_UNDER_REVIEW' : action === 'reject' ? 'REQUEST_REJECTED' : undefined;
    const mailId = template
      ? await ctx.mail.enqueue(tx, { template, recipient: existing.user.email, userId: existing.userId, requestId, payload: { requestId } })
      : undefined;
    return mailId;
  });
  ctx.mail.dispatch(out);
  return ctx.prisma.customRequest.findUniqueOrThrow({ where: { id: requestId }, include: requestInclude });
}
