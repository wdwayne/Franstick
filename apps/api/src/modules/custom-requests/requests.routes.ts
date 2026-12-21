import { Router } from 'express';
import { adminRequestsQuerySchema, customRequestBodySchema, issueQuoteSchema, LIMITS, paginationSchema, requestActionSchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import { actor, requireAuth, requireCustomer } from '../../middleware/auth';
import { imageUpload, uploadedFiles } from '../../middleware/upload';
import { notFound } from '../../utils/errors';
import { parseId } from '../../utils/ids';
import { sanitizeImage } from '../../utils/images';
import { pageArgs, paginated } from '../../utils/pagination';
import { deleteStorageObjects } from '../../utils/storageCleanup';
import { issueQuote, withdrawQuote } from '../quotes/quotes.service';
import { applyRequestAction, requestInclude, toRequestDto } from './requests.service';

export function customRequestsRoutes(ctx: AppContext) {
  const r = Router();
  const upload = imageUpload({ field: 'images', maxCount: LIMITS.requestImages.maxCount, maxBytes: LIMITS.requestImages.maxBytes });

  // CUS-01/02/03
  r.post('/', requireCustomer, upload, async (req, res) => {
    const me = actor(req);
    const { description } = customRequestBodySchema.parse(req.body);
    const clean = await Promise.all(uploadedFiles(req).map((f) => sanitizeImage(f.buffer))); // content-validated, EXIF-stripped
    const stored: { key: string; mime: string; size: number }[] = [];
    try {
      for (const img of clean)
        stored.push({
          key: (await ctx.storage.put({ data: img.data, ext: img.ext, mime: img.mime, visibility: 'private' })).key,
          mime: img.mime,
          size: img.data.length,
        });
      const created = await ctx.prisma.customRequest.create({
        data: { userId: me.id, description, images: { create: stored.map((s) => ({ storageKey: s.key, mimeType: s.mime, sizeBytes: s.size })) } },
        include: requestInclude,
      });
      res.status(201).json({ success: true, data: { request: toRequestDto(created, ctx.clock.now(), false) } });
    } catch (e) {
      await deleteStorageObjects(
        ctx,
        stored.map((s) => s.key),
      );
      throw e;
    }
  });

  r.get('/', requireCustomer, async (req, res) => {
    const q = paginationSchema.parse(req.query);
    const where = { userId: actor(req).id };
    const [total, rows] = await Promise.all([
      ctx.prisma.customRequest.count({ where }),
      ctx.prisma.customRequest.findMany({ where, include: requestInclude, orderBy: { submittedAt: 'desc' }, ...pageArgs(q) }),
    ]);
    const now = ctx.clock.now();
    res.json({
      success: true,
      data: paginated(
        rows.map((x) => toRequestDto(x, now, false)),
        total,
        q,
      ),
    });
  });

  const loadAccessible = async (id: string, me: { id: string; role: string }) => {
    const row = await ctx.prisma.customRequest.findUnique({ where: { id }, include: requestInclude });
    if (!row || (me.role !== 'ADMIN' && row.userId !== me.id)) throw notFound('Custom request'); // AT-04/16: don't reveal existence
    return row;
  };

  r.get('/:id', requireAuth, async (req, res) => {
    const me = actor(req);
    const row = await loadAccessible(parseId(req.params.id, 'Custom request'), me);
    res.json({ success: true, data: { request: toRequestDto(row, ctx.clock.now(), me.role === 'ADMIN') } });
  });

  // BR-15 / CUS-03: private images are only ever streamed through this authorised route.
  r.get('/:id/images/:imageId', requireAuth, async (req, res) => {
    const row = await loadAccessible(parseId(req.params.id, 'Custom request'), actor(req));
    const img = row.images.find((i) => i.id === parseId(req.params.imageId, 'Image'));
    if (!img) throw notFound('Image');
    const data = await ctx.storage.readPrivate(img.storageKey);
    res.set({
      'Content-Type': img.mimeType,
      'Content-Length': String(data.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    });
    res.send(data);
  });
  return r;
}

/** Mounted under /admin behind requireAdmin. */
export function adminRequestsRoutes(ctx: AppContext) {
  const r = Router();
  r.get('/custom-requests', async (req, res) => {
    const q = adminRequestsQuerySchema.parse(req.query);
    const where = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      ctx.prisma.customRequest.count({ where }),
      ctx.prisma.customRequest.findMany({ where, include: requestInclude, orderBy: { submittedAt: 'desc' }, ...pageArgs(q) }),
    ]);
    const now = ctx.clock.now();
    res.json({
      success: true,
      data: paginated(
        rows.map((x) => toRequestDto(x, now, true)),
        total,
        q,
      ),
    });
  });
  r.patch('/custom-requests/:id', async (req, res) => {
    const { action } = requestActionSchema.parse(req.body);
    const row = await applyRequestAction(ctx, parseId(req.params.id, 'Custom request'), action);
    res.json({ success: true, data: { request: toRequestDto(row, ctx.clock.now(), true) } });
  });
  r.post('/custom-requests/:id/quotes', async (req, res) => {
    const { amountJmd } = issueQuoteSchema.parse(req.body); // client cannot choose status or expiry
    const quote = await issueQuote(ctx, actor(req).id, parseId(req.params.id, 'Custom request'), amountJmd);
    res.status(201).json({ success: true, data: { quote } });
  });
  r.post('/quotes/:id/withdraw', async (req, res) => {
    res.json({ success: true, data: { quote: await withdrawQuote(ctx, parseId(req.params.id, 'Quote')) } });
  });
  return r;
}
