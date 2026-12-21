import { Router } from 'express';
import { adminOrdersQuerySchema, checkoutSchema, idempotencyKeySchema, orderStatusSchema, paginationSchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../db';
import { actor, requireAuth, requireCustomer } from '../../middleware/auth';
import { AppError, notFound } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { pageArgs, paginated } from '../../utils/pagination';
import { checkout, orderInclude, toOrderDto, transitionOrder } from './orders.service';

export function ordersRoutes(ctx: AppContext) {
  const r = Router();

  r.post('/', requireCustomer, async (req, res) => {
    const key = req.get('idempotency-key');
    if (!key) throw new AppError(400, 'BAD_REQUEST', 'The Idempotency-Key header is required');
    const { deliveryLocationId } = checkoutSchema.parse(req.body); // no prices, totals or fees are accepted (ORD-06)
    const out = await checkout(ctx, actor(req).id, { deliveryLocationId, idempotencyKey: idempotencyKeySchema.parse(key) });
    res.status(out.replayed ? 200 : 201).json({ success: true, data: out });
  });

  r.get('/', requireCustomer, async (req, res) => {
    const q = paginationSchema.parse(req.query);
    const where = { userId: actor(req).id };
    const [total, rows] = await Promise.all([
      ctx.prisma.order.count({ where }),
      ctx.prisma.order.findMany({ where, include: orderInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    ]);
    res.json({
      success: true,
      data: paginated(
        rows.map((o) => toOrderDto(o)),
        total,
        q,
      ),
    });
  });

  r.get('/:id', requireAuth, async (req, res) => {
    const me = actor(req);
    const o = await ctx.prisma.order.findUnique({ where: { id: parseId(req.params.id, 'Order') }, include: orderInclude });
    if (!o || (me.role !== 'ADMIN' && o.userId !== me.id)) throw notFound('Order'); // non-disclosing 404
    res.json({ success: true, data: { order: toOrderDto(o, me.role === 'ADMIN') } });
  });

  r.post('/:id/cancel', requireCustomer, async (req, res) => {
    res.json({
      success: true,
      data: { order: await transitionOrder(ctx, parseId(req.params.id, 'Order'), 'CANCELLED', { id: actor(req).id, role: 'CUSTOMER' }) },
    });
  });
  return r;
}

export function adminOrdersRoutes(ctx: AppContext) {
  const r = Router();
  r.get('/orders', async (req, res) => {
    const q = adminOrdersQuerySchema.parse(req.query);
    const where: Prisma.OrderWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { reference: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      ctx.prisma.order.count({ where }),
      ctx.prisma.order.findMany({ where, include: orderInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    ]);
    res.json({
      success: true,
      data: paginated(
        rows.map((o) => toOrderDto(o, true)),
        total,
        q,
      ),
    });
  });
  r.patch('/orders/:id/status', async (req, res) => {
    const { newStatus, note } = orderStatusSchema.parse(req.body);
    res.json({
      success: true,
      data: { order: await transitionOrder(ctx, parseId(req.params.id, 'Order'), newStatus, { id: actor(req).id, role: 'ADMIN' }, note) },
    });
  });
  return r;
}
