import { Router } from 'express';
import { addCartItemSchema, mergeCartSchema, updateCartItemSchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import { actor, requireCustomer } from '../../middleware/auth';
import { parseId } from '../../utils/ids';
import { addProduct, addQuote, buildCart, getOrCreateCart, mergeGuestCart, removeItem, setQuantity } from './cart.service';

export function cartRoutes(ctx: AppContext) {
  const r = Router();
  r.use(requireCustomer);
  const ok = (res: import('express').Response, cart: unknown, status = 200) => res.status(status).json({ success: true, data: { cart } });

  r.get('/', async (req, res) => ok(res, await buildCart(ctx, (await getOrCreateCart(ctx, actor(req).id)).id)));
  r.post('/items', async (req, res) => {
    const body = addCartItemSchema.parse(req.body);
    const me = actor(req).id;
    ok(res, 'productId' in body ? await addProduct(ctx, me, body.productId, body.quantity) : await addQuote(ctx, me, body.quoteId), 201);
  });
  r.patch('/items/:id', async (req, res) => {
    const { quantity } = updateCartItemSchema.parse(req.body);
    ok(res, await setQuantity(ctx, actor(req).id, parseId(req.params.id, 'Cart item'), quantity));
  });
  r.delete('/items/:id', async (req, res) => ok(res, await removeItem(ctx, actor(req).id, parseId(req.params.id, 'Cart item'))));
  r.post('/merge', async (req, res) => {
    const { items } = mergeCartSchema.parse(req.body);
    res.json({ success: true, data: await mergeGuestCart(ctx, actor(req).id, items) });
  });
  return r;
}
