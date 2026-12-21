import { Router } from 'express';
import { z } from 'zod';
import { productQuerySchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../db';
import { notFound, validation } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { pageArgs, paginated } from '../../utils/pagination';
import { productInclude, toCategoryDto, toProductDto } from './catalogue.service';

/** Public catalogue (CAT-01..08). Inactive products simply never match `isActive: true`. */
export function catalogueRoutes(ctx: AppContext) {
  const r = Router();

  r.get('/products', async (req, res) => {
    const q = productQuerySchema.parse(req.query);
    const where: Prisma.ProductWhereInput = { isActive: true };
    if (q.q) where.name = { contains: q.q, mode: 'insensitive' };
    if (q.categoryId) where.categoryId = q.categoryId;
    if (q.ids) {
      const ids = z.array(z.uuid()).max(50).safeParse(q.ids.split(',').filter(Boolean));
      if (!ids.success) throw validation('ids must be a comma-separated list of up to 50 ids');
      where.id = { in: ids.data };
    }
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      q.sort === 'price_asc'
        ? [{ priceJmd: 'asc' }, { id: 'asc' }]
        : q.sort === 'price_desc'
          ? [{ priceJmd: 'desc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }];
    const [total, rows] = await Promise.all([
      ctx.prisma.product.count({ where }),
      ctx.prisma.product.findMany({ where, orderBy, include: productInclude, ...pageArgs(q) }),
    ]);
    res.json({
      success: true,
      data: paginated(
        rows.map((p) => toProductDto(ctx, p)),
        total,
        q,
      ),
    });
  });

  r.get('/products/:id', async (req, res) => {
    const p = await ctx.prisma.product.findFirst({ where: { id: parseId(req.params.id, 'Product'), isActive: true }, include: productInclude });
    if (!p) throw notFound('Product'); // CAT-07: inactive == not found for the public
    res.json({ success: true, data: { product: toProductDto(ctx, p) } });
  });

  r.get('/categories', async (_req, res) => {
    const rows = await ctx.prisma.category.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    res.json({ success: true, data: { categories: rows.map((c) => toCategoryDto(c)) } });
  });

  r.get('/delivery-locations', async (_req, res) => {
    const rows = await ctx.prisma.deliveryLocation.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } });
    res.json({ success: true, data: { locations: rows.map((l) => ({ id: l.id, name: l.name, deliveryFeeJmd: l.deliveryFeeJmd })) } });
  });
  return r;
}
