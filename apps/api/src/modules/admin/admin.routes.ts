import { Router } from 'express';
import { z } from 'zod';
import { ADMIN_INVITE_HOURS, acceptInvitationSchema, invitationSchema, paginationSchema, tokenSchema } from '@sticker/shared';
import type { NotificationDto } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Limiters } from '../../middleware/rateLimit';
import { actor } from '../../middleware/auth';
import { AppError, notFound } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { pageArgs, paginated } from '../../utils/pagination';
import { assertAcceptablePassword, hashPassword } from '../../utils/password';
import { generateToken, hashToken } from '../../utils/tokens';
import { requestInclude, toRequestDto } from '../custom-requests/requests.service';
import { orderInclude, toOrderDto } from '../orders/orders.service';

const toNotificationDto = (n: {
  id: string;
  recipient: string;
  template: string;
  status: NotificationDto['status'];
  attempts: number;
  providerMessageId: string | null;
  lastError: string | null;
  createdAt: Date;
  sentAt: Date | null;
  nextAttemptAt: Date | null;
}): NotificationDto => ({
  id: n.id,
  recipient: n.recipient,
  template: n.template,
  status: n.status,
  attempts: n.attempts,
  providerMessageId: n.providerMessageId,
  lastError: n.lastError,
  createdAt: n.createdAt.toISOString(),
  sentAt: n.sentAt?.toISOString() ?? null,
  nextAttemptAt: n.nextAttemptAt?.toISOString() ?? null,
});

const invalid = () => new AppError(422, 'TOKEN_INVALID', 'This invitation is no longer valid.');

/** ADM-11/12 - public token exchange. Mounted WITHOUT requireAdmin: the token is the credential. */
export function adminPublicRoutes(ctx: AppContext, limits: Limiters) {
  const r = Router();

  const findUsable = async (raw: string) => {
    const inv = await ctx.prisma.adminInvitation.findUnique({ where: { tokenHash: hashToken(raw) } });
    if (!inv || inv.acceptedAt || inv.revokedAt) throw invalid(); // single use
    if (inv.expiresAt <= ctx.clock.now()) throw new AppError(422, 'TOKEN_EXPIRED', 'This invitation has expired. Ask an administrator to send a new one.'); // AT-17
    return inv;
  };

  r.post('/invitations/inspect', limits.invitation, async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    const inv = await findUsable(token);
    const existing = await ctx.prisma.user.findUnique({ where: { email: inv.email }, select: { isActive: true } });
    res.json({ success: true, data: { email: inv.email, existingAccount: !!existing?.isActive, expiresAt: inv.expiresAt.toISOString() } });
  });

  r.post('/invitations/accept', limits.invitation, async (req, res) => {
    const body = acceptInvitationSchema.parse(req.body);
    const inv = await findUsable(body.token);
    const existing = await ctx.prisma.user.findUnique({ where: { email: inv.email } });
    if (existing && !existing.isActive) throw invalid();

    let passwordHash: string | undefined;
    if (!existing) {
      const missing = (['name', 'phone', 'password'] as const).filter((k) => !body[k]);
      if (missing.length)
        throw new AppError(422, 'VALIDATION_ERROR', 'Name, phone and password are required to create your administrator account', {
          fields: missing.map((path) => ({ path, message: 'Required' })),
        });
      assertAcceptablePassword(body.password!, { email: inv.email });
      passwordHash = await hashPassword(body.password!);
    }
    await ctx.prisma.$transaction(async (tx) => {
      // The UPDATE is the single-use gate: only one concurrent acceptor can flip acceptedAt from NULL.
      const claim = await tx.adminInvitation.updateMany({
        where: { id: inv.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: ctx.clock.now() } },
        data: { acceptedAt: ctx.clock.now() },
      });
      if (claim.count !== 1) throw invalid();
      const user = existing
        ? await tx.user.update({ where: { id: existing.id }, data: { role: 'ADMIN', isVerified: true } }) // promotion happens only here, after token validation
        : await tx.user.create({
            data: { name: body.name!, email: inv.email, phone: body.phone!, passwordHash: passwordHash!, role: 'ADMIN', isVerified: true },
          });
      await tx.adminInvitation.update({ where: { id: inv.id }, data: { acceptedById: user.id } });
    });
    res.json({ success: true, data: { message: 'You are now an administrator. Please sign in.' } });
  });
  return r;
}

/** Mounted under /admin behind requireAdmin. */
export function adminRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/dashboard', async (_req, res) => {
    const [byStatus, openRequests, awaitingCustomer, failed, lowStock, recentOrders, recentRequests] = await Promise.all([
      ctx.prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
      ctx.prisma.customRequest.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
      ctx.prisma.customRequest.count({ where: { status: { in: ['QUOTE_ISSUED', 'QUOTE_ACCEPTED'] } } }),
      ctx.prisma.emailNotification.count({ where: { status: 'FAILED' } }),
      ctx.prisma.product.findMany({
        where: { isActive: true, stockQuantity: { lte: 5 } },
        orderBy: { stockQuantity: 'asc' },
        take: 8,
        select: { id: true, name: true, stockQuantity: true },
      }),
      ctx.prisma.order.findMany({ include: orderInclude, orderBy: { createdAt: 'desc' }, take: 5 }),
      ctx.prisma.customRequest.findMany({ include: requestInclude, orderBy: { submittedAt: 'desc' }, take: 5 }),
    ]);
    const orders = Object.fromEntries(
      ['PROCESSING', 'PREPARING', 'DISPATCHED', 'DELIVERED', 'CANCELLED'].map((s) => [s, byStatus.find((b) => b.status === s)?._count._all ?? 0]),
    );
    const now = ctx.clock.now();
    res.json({
      success: true,
      data: {
        orders,
        openRequests,
        awaitingCustomer,
        failedNotifications: failed,
        lowStock,
        recentOrders: recentOrders.map((o) => toOrderDto(o, true)),
        recentRequests: recentRequests.map((q) => toRequestDto(q, now, true)),
      },
    });
  });

  r.get('/notifications', async (req, res) => {
    const q = paginationSchema.extend({ status: z.enum(['PENDING', 'SENT', 'FAILED', 'SKIPPED']).optional() }).parse(req.query);
    const where = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      ctx.prisma.emailNotification.count({ where }),
      ctx.prisma.emailNotification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    ]);
    res.json({ success: true, data: paginated(rows.map(toNotificationDto), total, q) });
  });
  r.post('/notifications/:id/retry', async (req, res) => {
    res.json({ success: true, data: { notification: toNotificationDto(await ctx.mail.retry(parseId(req.params.id, 'Notification'))) } });
  });

  // ---- invitations
  r.get('/invitations', async (_req, res) => {
    const rows = await ctx.prisma.adminInvitation.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: { createdBy: { select: { name: true } } } });
    const now = ctx.clock.now();
    res.json({
      success: true,
      data: {
        invitations: rows.map((i) => ({
          id: i.id,
          email: i.email,
          createdBy: i.createdBy.name,
          createdAt: i.createdAt.toISOString(),
          expiresAt: i.expiresAt.toISOString(),
          status: i.acceptedAt ? 'ACCEPTED' : i.revokedAt ? 'REVOKED' : i.expiresAt <= now ? 'EXPIRED' : 'PENDING',
        })),
      },
    });
  });
  r.post('/invitations', async (req, res) => {
    const { email } = invitationSchema.parse(req.body);
    const existing = await ctx.prisma.user.findUnique({ where: { email } });
    if (existing?.role === 'ADMIN') throw new AppError(409, 'CONFLICT', 'That person is already an administrator');
    const now = ctx.clock.now();
    const id = await ctx.prisma.$transaction(async (tx) => {
      await tx.adminInvitation.updateMany({ where: { email, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } }); // one live invitation per address
      // Placeholder hash; the real token is minted when the email is sent, so it is never stored in the clear.
      const inv = await tx.adminInvitation.create({
        data: { email, tokenHash: hashToken(generateToken()), createdById: actor(req).id, expiresAt: new Date(now.getTime() + ADMIN_INVITE_HOURS * 3_600_000) },
      });
      return { inv, mail: await ctx.mail.enqueue(tx, { template: 'ADMIN_INVITATION', recipient: email, payload: { invitationId: inv.id } }) };
    });
    ctx.mail.dispatch(id.mail);
    res.status(201).json({ success: true, data: { invitation: { id: id.inv.id, email, expiresAt: id.inv.expiresAt.toISOString() } } });
  });
  r.delete('/invitations/:id', async (req, res) => {
    const done = await ctx.prisma.adminInvitation.updateMany({
      where: { id: parseId(req.params.id, 'Invitation'), acceptedAt: null, revokedAt: null },
      data: { revokedAt: ctx.clock.now() },
    });
    if (done.count === 0) throw notFound('Pending invitation');
    res.json({ success: true, data: { revoked: true } });
  });
  return r;
}
