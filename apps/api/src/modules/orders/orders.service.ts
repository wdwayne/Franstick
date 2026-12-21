import { canTransition, computeTotals, customerCanCancel, effectiveQuoteStatus, PAYMENT_METHOD } from '@sticker/shared';
import type { OrderDto, OrderStatus } from '@sticker/shared';
import type { AppContext } from '../../context';
import { lockRows } from '../../db';
import type { Prisma } from '../../db';
import { AppError, notFound, validation } from '../../utils/errors';
import { generateOrderReference, sha256 } from '../../utils/tokens';
import { quoteBlockingError } from '../quotes/quotes.service';

export const orderInclude = {
  items: { orderBy: [{ type: 'asc' }, { itemNameSnapshot: 'asc' }] },
  history: { orderBy: { changedAt: 'asc' }, include: { actor: { select: { name: true } } } },
  user: { select: { id: true, name: true, email: true, phone: true } },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function toOrderDto(o: OrderRow, admin = false): OrderDto {
  return {
    id: o.id,
    reference: o.reference,
    status: o.status,
    paymentMethod: PAYMENT_METHOD,
    deliveryLocationName: o.deliveryLocationName,
    subtotalJmd: o.subtotalJmd,
    deliveryFeeJmd: o.deliveryFeeJmd,
    totalJmd: o.totalJmd,
    createdAt: o.createdAt.toISOString(),
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    items: o.items.map((i) => ({
      id: i.id,
      type: i.type,
      name: i.itemNameSnapshot,
      unitPriceJmd: i.unitPriceJmd,
      quantity: i.quantity,
      lineTotalJmd: i.lineTotalJmd,
      productId: i.productId,
      quoteId: i.quoteId,
    })),
    history: o.history.map((h) => ({
      oldStatus: h.oldStatus,
      newStatus: h.newStatus,
      note: h.note,
      changedAt: h.changedAt.toISOString(),
      actor: h.actor?.name ?? null,
    })),
    canCancel: customerCanCancel(o.status),
    ...(admin ? { customer: o.user } : {}),
  };
}

const stockError = (productId: string, available: number) =>
  new AppError(409, 'INSUFFICIENT_STOCK', 'The requested quantity is unavailable.', { productId, available });

/**
 * TD §5.1 - the most important function in the system. One transaction:
 *   lock cart -> idempotency check -> lock product & quote rows (sorted ids) -> revalidate EVERYTHING from the DB
 *   -> compute totals server-side -> create order + snapshots -> deduct stock + ledger -> consume quotes -> clear cart.
 * Any thrown error rolls the whole thing back (ORD-09). Email is queued inside the tx and sent after commit.
 */
export async function checkout(ctx: AppContext, userId: string, input: { deliveryLocationId: string; idempotencyKey: string }) {
  const requestHash = sha256(JSON.stringify({ deliveryLocationId: input.deliveryLocationId }));
  const now = ctx.clock.now();

  const result = await ctx.prisma.$transaction(
    async (tx) => {
      const cart = await tx.cart.findUnique({ where: { userId } });
      if (cart) await lockRows(tx, 'Cart', [cart.id]); // serialises this customer's concurrent checkouts

      // ORD-10 / AT-18: a retry with the same key returns the original order; a different request is a conflict.
      const prior = await tx.order.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } }, include: orderInclude });
      if (prior) {
        if (prior.requestHash !== requestHash)
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'That Idempotency-Key was already used for a different checkout request');
        return { order: prior, replayed: true, mailId: undefined as string | undefined };
      }

      const lines = cart ? await tx.cartItem.findMany({ where: { cartId: cart.id }, orderBy: { createdAt: 'asc' } }) : [];
      if (!cart || lines.length === 0) throw new AppError(422, 'CART_EMPTY', 'Your cart is empty');

      const productIds = lines.flatMap((l) => (l.productId ? [l.productId] : []));
      const quoteIds = lines.flatMap((l) => (l.quoteId ? [l.quoteId] : []));
      await lockRows(tx, 'Product', productIds);
      await lockRows(tx, 'Quote', quoteIds);
      // Read AFTER locking: under READ COMMITTED this sees the latest committed stock (the last-unit race, AT-05).
      const products = new Map((await tx.product.findMany({ where: { id: { in: productIds } } })).map((p) => [p.id, p]));
      const quotes = new Map((await tx.quote.findMany({ where: { id: { in: quoteIds } }, include: { request: true } })).map((q) => [q.id, q]));

      const priced: { kind: 'PRODUCT' | 'QUOTE'; id: string; name: string; unitPriceJmd: number; quantity: number }[] = [];
      for (const l of lines) {
        if (l.productId) {
          const p = products.get(l.productId);
          if (!p || !p.isActive)
            throw new AppError(409, 'PRODUCT_UNAVAILABLE', `"${p?.name ?? 'A product'}" is no longer available`, { productId: l.productId });
          if (p.stockQuantity < l.quantity) throw stockError(p.id, p.stockQuantity);
          priced.push({ kind: 'PRODUCT', id: p.id, name: p.name, unitPriceJmd: p.priceJmd, quantity: l.quantity });
        } else {
          const q = quotes.get(l.quoteId!);
          if (!q || q.request.userId !== userId)
            throw new AppError(409, 'QUOTE_NOT_ACCEPTABLE', 'A quote in your cart is not available to you', { quoteId: l.quoteId });
          const blocking = quoteBlockingError(effectiveQuoteStatus(q, now)); // re-checks the checkout expiry (CUS-12)
          if (blocking) throw new AppError(blocking.status, blocking.code, blocking.message, { quoteId: q.id });
          priced.push({ kind: 'QUOTE', id: q.id, name: `Custom sticker: ${q.request.description.slice(0, 60)}`, unitPriceJmd: q.amountJmd, quantity: 1 });
        }
      }

      const location = await tx.deliveryLocation.findFirst({ where: { id: input.deliveryLocationId, isActive: true } });
      if (!location)
        throw validation('Choose a supported delivery location', { fields: [{ path: 'deliveryLocationId', message: 'Choose a supported delivery location' }] });

      const totals = computeTotals(
        priced.map((p) => ({ kind: p.kind, unitPriceJmd: p.unitPriceJmd, quantity: p.quantity })),
        location.deliveryFeeJmd,
      ); // BR-10

      let reference = generateOrderReference(now);
      for (let i = 0; i < 5 && (await tx.order.findUnique({ where: { reference }, select: { id: true } })); i++) reference = generateOrderReference(now);

      const order = await tx.order.create({
        data: {
          reference,
          userId,
          deliveryLocationId: location.id,
          deliveryLocationName: location.name, // snapshot (ORD-14)
          subtotalJmd: totals.subtotal,
          deliveryFeeJmd: totals.deliveryFee,
          totalJmd: totals.total,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          items: {
            create: priced.map((p) => ({
              type: p.kind,
              productId: p.kind === 'PRODUCT' ? p.id : null,
              quoteId: p.kind === 'QUOTE' ? p.id : null,
              itemNameSnapshot: p.name,
              unitPriceJmd: p.unitPriceJmd,
              quantity: p.quantity,
              lineTotalJmd: p.unitPriceJmd * p.quantity,
            })),
          },
          history: { create: { oldStatus: null, newStatus: 'PROCESSING', actorId: userId, note: 'Order placed' } },
        },
      });

      for (const p of priced.filter((x) => x.kind === 'PRODUCT')) {
        // Belt and braces: the conditional UPDATE can never drive stock negative even if the lock logic were wrong.
        const dec = await tx.product.updateMany({
          where: { id: p.id, stockQuantity: { gte: p.quantity } },
          data: { stockQuantity: { decrement: p.quantity } },
        });
        if (dec.count !== 1) throw stockError(p.id, products.get(p.id)?.stockQuantity ?? 0);
        await tx.inventoryMovement.create({
          data: {
            productId: p.id,
            orderId: order.id,
            actorId: userId,
            quantityChange: -p.quantity,
            reason: 'ORDER_PLACED',
            idempotencyKey: `order-placed:${order.id}:${p.id}`,
          },
        });
      }
      for (const p of priced.filter((x) => x.kind === 'QUOTE')) {
        const used = await tx.quote.updateMany({ where: { id: p.id, status: 'ACCEPTED' }, data: { status: 'PURCHASED' } });
        if (used.count !== 1) throw new AppError(409, 'QUOTE_ALREADY_PURCHASED', 'This quote has already been purchased', { quoteId: p.id });
        await tx.customRequest.update({ where: { id: quotes.get(p.id)!.requestId }, data: { status: 'ORDERED' } });
      }
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });

      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
      const mailId = await ctx.mail.enqueue(tx, {
        template: 'ORDER_CONFIRMATION',
        recipient: user.email,
        userId,
        orderId: order.id,
        payload: { orderId: order.id },
      });
      return { order: await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: orderInclude }), replayed: false, mailId };
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
  ctx.mail.dispatch(result.mailId); // after commit (BR-13)
  return { order: toOrderDto(result.order), replayed: result.replayed };
}

/**
 * Single choke-point for every status change. Customer cancel and admin transitions both land here so stock
 * restoration (BR-12) exists in exactly one place: under the order row lock, with a uniquely-keyed ledger row per
 * order item, so it can happen at most once even if two requests race.
 */
export async function transitionOrder(ctx: AppContext, orderId: string, newStatus: OrderStatus, by: { id: string; role: 'CUSTOMER' | 'ADMIN' }, note?: string) {
  const mailId = await ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Order', [orderId]);
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { items: true, user: { select: { email: true } } } });
    if (!order || (by.role === 'CUSTOMER' && order.userId !== by.id)) throw notFound('Order'); // AT-04
    if (by.role === 'CUSTOMER') {
      if (newStatus !== 'CANCELLED' || !customerCanCancel(order.status)) {
        throw new AppError(409, 'ORDER_NOT_CANCELLABLE', `An order that is ${order.status.toLowerCase()} cannot be cancelled`, { status: order.status });
      }
    } else if (!canTransition(order.status, newStatus)) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', `Cannot move an order from ${order.status} to ${newStatus}`, { from: order.status, to: newStatus });
    }

    await tx.order.update({ where: { id: orderId }, data: { status: newStatus, cancelledAt: newStatus === 'CANCELLED' ? ctx.clock.now() : undefined } });

    if (newStatus === 'CANCELLED') {
      const productItems = order.items.filter((i) => i.type === 'PRODUCT' && i.productId); // quote items never consumed stock (ORD-19)
      await lockRows(
        tx,
        'Product',
        productItems.map((i) => i.productId!),
      );
      for (const item of productItems) {
        await tx.inventoryMovement.create({
          data: {
            productId: item.productId!,
            orderId,
            actorId: by.id,
            quantityChange: item.quantity,
            reason: 'ORDER_CANCELLED',
            idempotencyKey: `order-cancel:${item.id}`,
          },
        });
        await tx.product.update({ where: { id: item.productId! }, data: { stockQuantity: { increment: item.quantity } } });
      }
    }
    await tx.orderStatusHistory.create({
      data: { orderId, actorId: by.id, oldStatus: order.status, newStatus, note: note ?? (by.role === 'CUSTOMER' ? 'Cancelled by customer' : null) },
    });

    const template = newStatus === 'CANCELLED' ? 'ORDER_CANCELLED' : newStatus === 'DISPATCHED' ? 'ORDER_DISPATCHED' : null;
    return template ? ctx.mail.enqueue(tx, { template, recipient: order.user.email, userId: order.userId, orderId, payload: { orderId } }) : undefined;
  });
  ctx.mail.dispatch(mailId);
  return toOrderDto(await ctx.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude }), by.role === 'ADMIN');
}
