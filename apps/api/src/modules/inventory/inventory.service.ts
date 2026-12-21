import { randomUUID } from 'node:crypto';
import type { AppContext } from '../../context';
import { lockRows } from '../../db';
import { AppError, notFound } from '../../utils/errors';

/**
 * ADM-05/06, TD §5.3. Lock the product row, compute the result, refuse if negative, write stock + ledger row
 * in ONE transaction. The unique idempotencyKey makes a retried request a no-op that returns the first result.
 */
export async function adjustStock(
  ctx: AppContext,
  input: { productId: string; quantityChange: number; note?: string; actorId: string; idempotencyKey?: string },
) {
  const key = input.idempotencyKey ?? `admin-adjust:${randomUUID()}`;
  return ctx.prisma.$transaction(async (tx) => {
    await lockRows(tx, 'Product', [input.productId]);
    const product = await tx.product.findUnique({ where: { id: input.productId } });
    if (!product) throw notFound('Product');

    const prior = await tx.inventoryMovement.findUnique({ where: { idempotencyKey: key } });
    if (prior) {
      if (prior.productId !== input.productId || prior.quantityChange !== input.quantityChange) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'That Idempotency-Key was already used for a different adjustment');
      }
      return { product, movement: prior, replayed: true };
    }
    const next = product.stockQuantity + input.quantityChange;
    if (next < 0) {
      throw new AppError(422, 'VALIDATION_ERROR', `Stock cannot go below zero (currently ${product.stockQuantity})`, {
        fields: [{ path: 'quantityChange', message: `Cannot remove ${-input.quantityChange}; only ${product.stockQuantity} in stock` }],
        available: product.stockQuantity,
      });
    }
    const updated = await tx.product.update({ where: { id: product.id }, data: { stockQuantity: next } });
    const movement = await tx.inventoryMovement.create({
      data: {
        productId: product.id,
        actorId: input.actorId,
        quantityChange: input.quantityChange,
        reason: 'ADMIN_ADJUSTMENT',
        note: input.note,
        idempotencyKey: key,
      },
    });
    return { product: updated, movement, replayed: false };
  });
}
