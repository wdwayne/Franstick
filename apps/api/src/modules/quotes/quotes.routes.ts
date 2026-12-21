import { Router } from 'express';
import type { AppContext } from '../../context';
import { actor, requireAuth, requireCustomer } from '../../middleware/auth';
import { notFound } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { acceptQuote, declineQuote, toQuoteDto } from './quotes.service';

export function quotesRoutes(ctx: AppContext) {
  const r = Router();
  r.get('/:id', requireAuth, async (req, res) => {
    const me = actor(req);
    const q = await ctx.prisma.quote.findUnique({ where: { id: parseId(req.params.id, 'Quote') }, include: { request: true, cartItem: true } });
    if (!q || (me.role !== 'ADMIN' && q.request.userId !== me.id)) throw notFound('Quote');
    res.json({ success: true, data: { quote: toQuoteDto(q, ctx.clock.now(), !!q.cartItem) } });
  });
  r.post('/:id/accept', requireCustomer, async (req, res) => {
    res.json({ success: true, data: { quote: await acceptQuote(ctx, actor(req).id, parseId(req.params.id, 'Quote')) } });
  });
  r.post('/:id/decline', requireCustomer, async (req, res) => {
    res.json({ success: true, data: { quote: await declineQuote(ctx, actor(req).id, parseId(req.params.id, 'Quote')) } });
  });
  return r;
}
