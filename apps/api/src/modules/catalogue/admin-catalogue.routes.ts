import { Router } from 'express';
import { z } from 'zod';
import {
  categorySchema,
  idempotencyKeySchema,
  inventoryAdjustSchema,
  LIMITS,
  paginationSchema,
  productCreateSchema,
  productStatusSchema,
  productUpdateSchema,
} from '@sticker/shared';
import type { AppContext } from '../../context';
import { lockRows, Prisma } from '../../db';
import { actor } from '../../middleware/auth';
import { imageUpload, uploadedFiles } from '../../middleware/upload';
import { AppError, notFound, validation } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { sanitizeImage } from '../../utils/images';
import { pageArgs, paginated } from '../../utils/pagination';
import { deleteStorageObjects } from '../../utils/storageCleanup';
import { adjustStock } from '../inventory/inventory.service';
import { productInclude, toCategoryDto, toProductDto } from './catalogue.service';

/** Mounted under /admin behind requireAdmin. */
export function adminCatalogueRoutes(ctx: AppContext) {
  const r = Router();
  const upload = imageUpload({ field: 'images', maxCount: LIMITS.productImages.maxCount, maxBytes: LIMITS.productImages.maxBytes });

  // ---- categories (ADM-02)
  r.get('/categories', async (_req, res) => {
    const rows = await ctx.prisma.category.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { products: true } } } });
    res.json({ success: true, data: { categories: rows.map((c) => ({ ...toCategoryDto(c, true), productCount: c._count.products })) } });
  });
  const dupCategory = async (name: string, exceptId?: string) => {
    const dup = await ctx.prisma.category.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) } });
    if (dup) throw new AppError(409, 'CONFLICT', 'A category with that name already exists');
  };
  r.post('/categories', async (req, res) => {
    const b = categorySchema.parse(req.body);
    await dupCategory(b.name);
    const c = await ctx.prisma.category.create({ data: { name: b.name, isActive: b.isActive ?? true } });
    res.status(201).json({ success: true, data: { category: toCategoryDto(c, true) } });
  });
  r.patch('/categories/:id', async (req, res) => {
    const id = parseId(req.params.id, 'Category');
    const b = categorySchema.partial().parse(req.body);
    if (b.name) await dupCategory(b.name, id);
    const c = await ctx.prisma.category.update({ where: { id }, data: b }).catch(() => {
      throw notFound('Category');
    });
    res.json({ success: true, data: { category: toCategoryDto(c, true) } });
  });

  // ---- products
  r.get('/products', async (req, res) => {
    const q = paginationSchema
      .extend({ q: z.string().trim().max(100).optional(), isActive: z.enum(['true', 'false']).optional(), categoryId: z.uuid().optional() })
      .parse(req.query);
    const where: Prisma.ProductWhereInput = {
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.isActive ? { isActive: q.isActive === 'true' } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
    };
    const [total, rows] = await Promise.all([
      ctx.prisma.product.count({ where }),
      ctx.prisma.product.findMany({ where, include: productInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    ]);
    res.json({
      success: true,
      data: paginated(
        rows.map((p) => toProductDto(ctx, p, true)),
        total,
        q,
      ),
    });
  });
  r.get('/products/:id', async (req, res) => {
    const p = await ctx.prisma.product.findUnique({ where: { id: parseId(req.params.id, 'Product') }, include: productInclude });
    if (!p) throw notFound('Product');
    res.json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  const assertCategoryUsable = async (id: string) => {
    const c = await ctx.prisma.category.findUnique({ where: { id } });
    if (!c || !c.isActive) throw validation('Choose an active category', { fields: [{ path: 'categoryId', message: 'Choose an active category' }] });
  };

  r.post('/products', async (req, res) => {
    const me = actor(req);
    const { stockQuantity, ...data } = productCreateSchema.parse(req.body);
    await assertCategoryUsable(data.categoryId);
    const p = await ctx.prisma.$transaction(async (tx) => {
      const created = await tx.product.create({ data: { ...data, stockQuantity } });
      if (stockQuantity > 0) {
        await tx.inventoryMovement.create({
          data: { productId: created.id, actorId: me.id, quantityChange: stockQuantity, reason: 'INITIAL_STOCK', idempotencyKey: `initial:${created.id}` },
        });
      }
      return tx.product.findUniqueOrThrow({ where: { id: created.id }, include: productInclude });
    });
    res.status(201).json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  // Stock is deliberately NOT editable here; it only changes through the ledgered inventory endpoint.
  r.patch('/products/:id', async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const data = productUpdateSchema.parse(req.body);
    if (data.categoryId) await assertCategoryUsable(data.categoryId);
    const p = await ctx.prisma.product.update({ where: { id }, data, include: productInclude }).catch((e) => {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw notFound('Product');
      throw e;
    });
    res.json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  // ADM-04: deactivation hides + blocks purchase; order snapshots are untouched.
  r.patch('/products/:id/status', async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const { isActive } = productStatusSchema.parse(req.body);
    const p = await ctx.prisma.product.update({ where: { id }, data: { isActive }, include: productInclude }).catch(() => {
      throw notFound('Product');
    });
    res.json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  r.post('/products/:id/images', upload, async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const files = uploadedFiles(req);
    if (files.length === 0) throw validation('Attach at least one image', { fields: [{ path: 'images', message: 'Attach at least one image' }] });
    const product = await ctx.prisma.product.findUnique({ where: { id }, include: { images: true } });
    if (!product) throw notFound('Product');
    if (product.images.length + files.length > LIMITS.productImages.maxCount) {
      throw validation(`A product can have at most ${LIMITS.productImages.maxCount} images`, {
        fields: [{ path: 'images', message: `A product can have at most ${LIMITS.productImages.maxCount} images (it has ${product.images.length})` }],
      });
    }
    const clean = await Promise.all(files.map((f) => sanitizeImage(f.buffer))); // validate everything before storing anything
    const keys: string[] = [];
    try {
      for (const img of clean) keys.push((await ctx.storage.put({ data: img.data, ext: img.ext, mime: img.mime, visibility: 'public' })).key);
      await ctx.prisma.$transaction(async (tx) => {
        await lockRows(tx, 'Product', [id]); // serialises concurrent uploads so the limit can't be raced
        const existing = await tx.productImage.findMany({ where: { productId: id }, select: { displayOrder: true } });
        if (existing.length + keys.length > LIMITS.productImages.maxCount) throw validation('A product can have at most 5 images');
        let order = existing.reduce((m, i) => Math.max(m, i.displayOrder), -1) + 1;
        for (const storageKey of keys) await tx.productImage.create({ data: { productId: id, storageKey, displayOrder: order++ } });
      });
    } catch (e) {
      await deleteStorageObjects(ctx, keys);
      throw e;
    }
    const p = await ctx.prisma.product.findUniqueOrThrow({ where: { id }, include: productInclude });
    res.status(201).json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  r.delete('/products/:id/images/:imageId', async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const img = await ctx.prisma.productImage.findFirst({ where: { id: parseId(req.params.imageId, 'Image'), productId: id } });
    if (!img) throw notFound('Image');
    await ctx.prisma.productImage.delete({ where: { id: img.id } });
    await deleteStorageObjects(ctx, [img.storageKey]);
    const p = await ctx.prisma.product.findUniqueOrThrow({ where: { id }, include: productInclude });
    res.json({ success: true, data: { product: toProductDto(ctx, p, true) } });
  });

  // ---- inventory (ADM-05/06)
  r.patch('/products/:id/inventory', async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const body = inventoryAdjustSchema.parse(req.body);
    const rawKey = req.get('idempotency-key');
    const idempotencyKey = rawKey ? `admin:${idempotencyKeySchema.parse(rawKey)}` : undefined;
    const out = await adjustStock(ctx, { productId: id, quantityChange: body.quantityChange, note: body.note, actorId: actor(req).id, idempotencyKey });
    const p = await ctx.prisma.product.findUniqueOrThrow({ where: { id }, include: productInclude });
    res.status(out.replayed ? 200 : 201).json({ success: true, data: { product: toProductDto(ctx, p, true), replayed: out.replayed } });
  });
  r.get('/products/:id/inventory', async (req, res) => {
    const id = parseId(req.params.id, 'Product');
    const rows = await ctx.prisma.inventoryMovement.findMany({
      where: { productId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { actor: { select: { name: true } } },
    });
    res.json({
      success: true,
      data: {
        movements: rows.map((m) => ({
          id: m.id,
          quantityChange: m.quantityChange,
          reason: m.reason,
          note: m.note,
          orderId: m.orderId,
          actor: m.actor?.name ?? null,
          createdAt: m.createdAt.toISOString(),
        })),
      },
    });
  });
  return r;
}
