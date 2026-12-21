import { effectiveQuoteStatus, LIMITS } from '@sticker/shared';
import type { CartAdjustment, CartDto, CartItemDto, CartIssue } from '@sticker/shared';
import type { AppContext } from '../../context';
import { lockRows, Prisma } from '../../db';
import type { Tx } from '../../db';
import { AppError, notFound } from '../../utils/errors';
import { firstImageUrl } from '../catalogue/catalogue.service';
import { quoteBlockingError } from '../quotes/quotes.service';

const itemInclude = {
  product: { include: { images: { orderBy: { displayOrder: 'asc' }, take: 1 } } },
  quote: { include: { request: { select: { description: true, userId: true } } } },
} satisfies Prisma.CartItemInclude;

export async function getOrCreateCart(ctx: AppContext, userId: string) {
  return ctx.prisma.cart.upsert({ where: { userId }, create: { userId }, update: {} });
}

/** CART-04/10: prices, stock and quote validity are always recomputed from the database - never from the client. */
export async function buildCart(ctx: AppContext, cartId: string): Promise<CartDto> {
  const now = ctx.clock.now();
  const rows = await ctx.prisma.cartItem.findMany({ where: { cartId }, include: itemInclude, orderBy: { createdAt: 'asc' } });
  const items: CartItemDto[] = rows.map((row) => {
    if (row.product) {
      const p = row.product;
      let issue: CartIssue | undefined;
      if (!p.isActive) issue = 'PRODUCT_UNAVAILABLE';
      else if (p.stockQuantity < row.quantity) issue = 'INSUFFICIENT_STOCK';
      return {
        id: row.id,
        type: 'PRODUCT',
        productId: p.id,
        name: p.name,
        imageUrl: firstImageUrl(ctx, p),
        unitPriceJmd: p.priceJmd,
        quantity: row.quantity,
        lineTotalJmd: p.priceJmd * row.quantity,
        available: !issue,
        issue,
        availableQuantity: p.isActive ? p.stockQuantity : 0,
      };
    }
    const q = row.quote!;
    const blocking = quoteBlockingError(effectiveQuoteStatus(q, now));
    return {
      id: row.id,
      type: 'QUOTE',
      quoteId: q.id,
      name: `Custom sticker: ${q.request.description.slice(0, 50)}`,
      imageUrl: null,
      unitPriceJmd: q.amountJmd,
      quantity: 1,
      lineTotalJmd: q.amountJmd,
      available: !blocking,
      issue: blocking?.code as CartIssue | undefined,
      checkoutExpiresAt: q.acceptedCheckoutExpiresAt?.toISOString() ?? null,
    };
  });
  return {
    id: cartId,
    items,
    subtotalJmd: items.filter((i) => i.available).reduce((s, i) => s + i.lineTotalJmd, 0),
    hasIssues: items.some((i) => !i.available),
  };
}

const stockError = (productId: string, available: number) =>
  new AppError(409, 'INSUFFICIENT_STOCK', 'The requested quantity is unavailable.', { productId, available });

async function loadSellable(tx: Tx, productId: string) {
  const p = await tx.product.findUnique({ where: { id: productId } });
  if (!p || !p.isActive) throw new AppError(409, 'PRODUCT_UNAVAILABLE', 'This product is no longer available');
  return p;
}

export async function addProduct(ctx: AppContext, userId: string, productId: string, quantity: number) {
  const cart = await getOrCreateCart(ctx, userId);
  await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Cart', [cart.id]); // serialise concurrent adds so quantities can't be lost or duplicated
    const p = await loadSellable(tx, productId);
    const existing = await tx.cartItem.findUnique({ where: { cartId_productId: { cartId: cart.id, productId } } });
    const next = (existing?.quantity ?? 0) + quantity;
    if (p.stockQuantity <= 0) throw stockError(productId, 0); // CAT-06: out-of-stock products can't be added
    if (next > p.stockQuantity) throw stockError(productId, p.stockQuantity);
    if (next > LIMITS.maxLineQuantity) throw new AppError(422, 'VALIDATION_ERROR', `You can order at most ${LIMITS.maxLineQuantity} of one item`);
    if (existing) await tx.cartItem.update({ where: { id: existing.id }, data: { quantity: next } });
    else await tx.cartItem.create({ data: { cartId: cart.id, productId, quantity: next } });
  });
  return buildCart(ctx, cart.id);
}

export async function addQuote(ctx: AppContext, userId: string, quoteId: string) {
  const cart = await getOrCreateCart(ctx, userId);
  const q = await ctx.prisma.quote.findUnique({ where: { id: quoteId }, include: { request: true } });
  if (!q || q.request.userId !== userId) throw notFound('Quote');
  const blocking = quoteBlockingError(effectiveQuoteStatus(q, ctx.clock.now()));
  if (blocking) throw blocking;
  try {
    await ctx.prisma.cartItem.create({ data: { cartId: cart.id, quoteId, quantity: 1 } });
  } catch (e) {
    // CART-06: unique(quoteId) means a quote lives in at most one cart, once.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      throw new AppError(409, 'QUOTE_ALREADY_IN_CART', 'This quote is already in a cart');
    throw e;
  }
  return buildCart(ctx, cart.id);
}

async function ownItem(ctx: AppContext, userId: string, itemId: string) {
  const item = await ctx.prisma.cartItem.findUnique({ where: { id: itemId }, include: { cart: true } });
  if (!item || item.cart.userId !== userId) throw notFound('Cart item');
  return item;
}

export async function setQuantity(ctx: AppContext, userId: string, itemId: string, quantity: number) {
  const item = await ownItem(ctx, userId, itemId);
  if (!item.productId) throw new AppError(422, 'VALIDATION_ERROR', 'A custom quote always has quantity one');
  const p = await loadSellable(ctx.prisma, item.productId);
  if (quantity > p.stockQuantity) throw stockError(p.id, p.stockQuantity);
  await ctx.prisma.cartItem.update({ where: { id: item.id }, data: { quantity } });
  return buildCart(ctx, item.cartId);
}

export async function removeItem(ctx: AppContext, userId: string, itemId: string) {
  const item = await ownItem(ctx, userId, itemId);
  await ctx.prisma.cartItem.delete({ where: { id: item.id } });
  return buildCart(ctx, item.cartId);
}

/** CART-07/08/09: combine duplicates, cap to stock, tell the customer about every adjustment. Client prices don't exist in the schema. */
export async function mergeGuestCart(ctx: AppContext, userId: string, guest: { productId: string; quantity: number }[]) {
  const cart = await getOrCreateCart(ctx, userId);
  const wanted = new Map<string, number>();
  for (const g of guest) wanted.set(g.productId, (wanted.get(g.productId) ?? 0) + g.quantity);
  const adjustments: CartAdjustment[] = [];

  await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Cart', [cart.id]);
    const products = await tx.product.findMany({ where: { id: { in: [...wanted.keys()] } } });
    const byId = new Map(products.map((p) => [p.id, p]));
    const existing = new Map((await tx.cartItem.findMany({ where: { cartId: cart.id, productId: { not: null } } })).map((i) => [i.productId!, i]));
    for (const [productId, guestQty] of wanted) {
      const p = byId.get(productId);
      if (!p || !p.isActive) {
        adjustments.push({ productId, requested: guestQty, applied: 0, reason: 'UNAVAILABLE' });
        continue;
      }
      const have = existing.get(productId)?.quantity ?? 0;
      const desired = have + guestQty;
      const final = Math.min(desired, p.stockQuantity, LIMITS.maxLineQuantity);
      if (final < desired) adjustments.push({ productId, name: p.name, requested: guestQty, applied: Math.max(0, final - have), reason: 'STOCK_LIMIT' });
      const row = existing.get(productId);
      if (final <= 0) {
        if (row) await tx.cartItem.delete({ where: { id: row.id } });
      } else if (row) await tx.cartItem.update({ where: { id: row.id }, data: { quantity: final } });
      else await tx.cartItem.create({ data: { cartId: cart.id, productId, quantity: final } });
    }
  });
  return { cart: await buildCart(ctx, cart.id), adjustments };
}
