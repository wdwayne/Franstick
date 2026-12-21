import { formatJamaica, formatJmd } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { EmailNotification } from '../../generated/prisma/client';
import { generateToken, hashToken } from '../../utils/tokens';
import { issueResetToken, issueVerificationToken } from '../auth/tokens';

export class SkipEmail extends Error {}
export interface Rendered {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(title: string, lines: string[], cta?: { label: string; url: string }): Rendered {
  const text = [title, '', ...lines, ...(cta ? ['', `${cta.label}: ${cta.url}`] : []), '', '- The Sticker Shop'].join('\n');
  const html = `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#111">
<h2 style="margin:0 0 12px">${esc(title)}</h2>${lines.map((l) => `<p style="margin:8px 0">${esc(l)}</p>`).join('')}
${cta ? `<p style="margin:20px 0"><a href="${esc(cta.url)}" style="background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${esc(cta.label)}</a></p>` : ''}
<p style="color:#666;font-size:12px">The Sticker Shop - Jamaica</p></div>`;
  return { subject: title, text, html };
}

/**
 * Renders at SEND time from ids in the payload. Token-bearing emails mint a fresh token here, so a raw
 * token is never persisted in EmailNotification (MAIL spec: "do not store sensitive token values").
 */
export async function renderEmail(ctx: AppContext, n: EmailNotification): Promise<Rendered> {
  const url = (p: string) => `${ctx.env.FRONTEND_URL.replace(/\/$/, '')}${p}`;
  const p = n.payload as Record<string, string | undefined>;
  const { prisma } = ctx;

  switch (n.template) {
    case 'VERIFY_EMAIL': {
      const user = await prisma.user.findUnique({ where: { id: p.userId! } });
      if (!user || !user.isActive) throw new SkipEmail('account no longer active');
      if (!p.newEmail && user.isVerified) throw new SkipEmail('already verified');
      const token = await issueVerificationToken(ctx, user.id, p.newEmail);
      return layout('Verify your email address', [`Hi ${user.name}, please confirm your email to activate your account. This link expires in 24 hours.`], {
        label: 'Verify email',
        url: url(`/verify-email?token=${token}`),
      });
    }
    case 'PASSWORD_RESET': {
      const user = await prisma.user.findUnique({ where: { id: p.userId! } });
      if (!user || !user.isActive) throw new SkipEmail('account no longer active');
      const token = await issueResetToken(ctx, user.id);
      return layout(
        'Reset your password',
        ['Use the button below to choose a new password. The link works once and expires in one hour. If you did not ask for this, you can ignore this email.'],
        { label: 'Reset password', url: url(`/reset-password?token=${token}`) },
      );
    }
    case 'ADMIN_INVITATION': {
      const inv = await prisma.adminInvitation.findUnique({ where: { id: p.invitationId! } });
      if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt <= ctx.clock.now()) throw new SkipEmail('invitation no longer valid');
      const token = generateToken();
      await prisma.adminInvitation.update({ where: { id: inv.id }, data: { tokenHash: hashToken(token) } });
      return layout(
        'You have been invited as an administrator',
        [`This invitation expires ${formatJamaica(inv.expiresAt)} (Jamaica time) and can be used once.`],
        { label: 'Accept invitation', url: url(`/admin/accept-invite?token=${token}`) },
      );
    }
    case 'ORDER_CONFIRMATION':
    case 'ORDER_CANCELLED':
    case 'ORDER_DISPATCHED': {
      const order = await prisma.order.findUnique({ where: { id: p.orderId! }, include: { items: true } });
      if (!order) throw new SkipEmail('order missing');
      const link = { label: 'View order', url: url(`/orders/${order.id}`) };
      if (n.template === 'ORDER_CANCELLED')
        return layout(`Order ${order.reference} cancelled`, ['Your order has been cancelled. Any catalogue stock has been released.'], link);
      if (n.template === 'ORDER_DISPATCHED')
        return layout(
          `Order ${order.reference} is on its way`,
          [`Your order is dispatched for ${order.deliveryLocationName}. Please have ${formatJmd(order.totalJmd)} ready (cash on delivery).`],
          link,
        );
      return layout(
        `Order ${order.reference} confirmed`,
        [
          ...order.items.map((i) => `${i.quantity} x ${i.itemNameSnapshot} - ${formatJmd(i.lineTotalJmd)}`),
          `Delivery to ${order.deliveryLocationName}: ${order.deliveryFeeJmd === 0 ? 'free' : formatJmd(order.deliveryFeeJmd)}`,
          `Total: ${formatJmd(order.totalJmd)}`,
          'Payment method: Cash on delivery',
        ],
        link,
      );
    }
    case 'REQUEST_UNDER_REVIEW':
    case 'REQUEST_REJECTED': {
      const r = await prisma.customRequest.findUnique({ where: { id: p.requestId! } });
      if (!r) throw new SkipEmail('request missing');
      const link = { label: 'View request', url: url(`/custom-requests/${r.id}`) };
      return n.template === 'REQUEST_REJECTED'
        ? layout('Update on your custom sticker request', ['Unfortunately we are unable to make this custom sticker.'], link)
        : layout(
            'Your custom sticker request is being quoted',
            ['Good news - we have accepted your request for quoting and will send you a fixed price soon.'],
            link,
          );
    }
    case 'QUOTE_ISSUED': {
      const q = await prisma.quote.findUnique({ where: { id: p.quoteId! } });
      if (!q) throw new SkipEmail('quote missing');
      return layout(
        'Your custom sticker quote is ready',
        [
          `Quoted price: ${formatJmd(q.amountJmd)} (fixed, total for this request).`,
          `Accept it by ${formatJamaica(q.expiresAt)} (Jamaica time) - after that the quote expires.`,
        ],
        { label: 'Review quote', url: url(`/custom-requests/${q.requestId}`) },
      );
    }
    case 'QUOTE_DECISION_ADMIN': {
      const q = await prisma.quote.findUnique({ where: { id: p.quoteId! }, include: { request: { include: { user: true } } } });
      if (!q) throw new SkipEmail('quote missing');
      return layout(
        `Quote ${p.decision === 'ACCEPTED' ? 'accepted' : 'declined'} by ${q.request.user.name}`,
        [`Quote for ${formatJmd(q.amountJmd)} was ${String(p.decision).toLowerCase()}.`],
        { label: 'Open request', url: url(`/admin/requests/${q.requestId}`) },
      );
    }
  }
}
