import { describe, expect, it } from 'vitest';
import { canTransition, checkoutExpiry, computeTotals, customerCanCancel, effectiveQuoteStatus, quoteExpiry } from './index';
import { emailSchema, passwordSchema, phoneSchema, addCartItemSchema, inventoryAdjustSchema } from './index';

describe('order transitions (ORD-16)', () => {
  it('allows only the documented moves', () => {
    expect(canTransition('PROCESSING', 'PREPARING')).toBe(true);
    expect(canTransition('PROCESSING', 'CANCELLED')).toBe(true);
    expect(canTransition('PREPARING', 'DISPATCHED')).toBe(true);
    expect(canTransition('PREPARING', 'CANCELLED')).toBe(true);
    expect(canTransition('DISPATCHED', 'DELIVERED')).toBe(true);
  });
  it('rejects skips, reversals and any move out of a terminal state', () => {
    expect(canTransition('PROCESSING', 'DISPATCHED')).toBe(false);
    expect(canTransition('DISPATCHED', 'CANCELLED')).toBe(false);
    expect(canTransition('DELIVERED', 'PROCESSING')).toBe(false);
    expect(canTransition('CANCELLED', 'PROCESSING')).toBe(false);
  });
  it('lets customers cancel only while Processing or Preparing (ORD-17/20)', () => {
    expect(customerCanCancel('PROCESSING')).toBe(true);
    expect(customerCanCancel('PREPARING')).toBe(true);
    for (const s of ['DISPATCHED', 'DELIVERED', 'CANCELLED'] as const) expect(customerCanCancel(s)).toBe(false);
  });
});

describe('quote expiry (CUS-08/10)', () => {
  const issued = new Date('2026-12-01T12:00:00Z');
  it('computes seven calendar days', () => {
    expect(quoteExpiry(issued).toISOString()).toBe('2026-12-08T12:00:00.000Z');
    expect(checkoutExpiry(issued).toISOString()).toBe('2026-12-08T12:00:00.000Z');
  });
  it('treats the exact expiry instant as expired', () => {
    const q = { status: 'ISSUED' as const, expiresAt: quoteExpiry(issued), acceptedCheckoutExpiresAt: null };
    expect(effectiveQuoteStatus(q, new Date('2026-12-08T11:59:59Z'))).toBe('ISSUED');
    expect(effectiveQuoteStatus(q, new Date('2026-12-08T12:00:00Z'))).toBe('EXPIRED');
  });
  it('applies the separate checkout window to accepted quotes', () => {
    const q = { status: 'ACCEPTED' as const, expiresAt: quoteExpiry(issued), acceptedCheckoutExpiresAt: new Date('2026-12-10T00:00:00Z') };
    expect(effectiveQuoteStatus(q, new Date('2026-12-09T00:00:00Z'))).toBe('ACCEPTED'); // past quote expiry, inside checkout window
    expect(effectiveQuoteStatus(q, new Date('2026-12-10T00:00:00Z'))).toBe('EXPIRED');
  });
  it('never resurrects terminal states', () => {
    const q = { status: 'PURCHASED' as const, expiresAt: issued, acceptedCheckoutExpiresAt: issued };
    expect(effectiveQuoteStatus(q, new Date('2030-01-01'))).toBe('PURCHASED');
  });
});

describe('integer money (BR-01/10)', () => {
  it('sums product + quote subtotal + delivery fee', () => {
    const t = computeTotals(
      [
        { kind: 'PRODUCT', unitPriceJmd: 500, quantity: 3 },
        { kind: 'QUOTE', unitPriceJmd: 2500, quantity: 1 },
        { kind: 'QUOTE', unitPriceJmd: 1000, quantity: 1 },
      ],
      100,
    );
    expect(t).toEqual({ productSubtotal: 1500, quoteSubtotal: 3500, subtotal: 5000, deliveryFee: 100, total: 5100 });
  });
  it('rejects floats and negatives', () => {
    expect(() => computeTotals([{ kind: 'PRODUCT', unitPriceJmd: 10.5, quantity: 1 }], 0)).toThrow();
    expect(() => computeTotals([{ kind: 'PRODUCT', unitPriceJmd: 10, quantity: 0 }], 0)).toThrow();
    expect(() => computeTotals([], -1)).toThrow();
  });
});

describe('validation schemas', () => {
  it('normalises emails case-insensitively', () => expect(emailSchema.parse('  Ann@Example.COM ')).toBe('ann@example.com'));
  it('enforces 8-128 password length with no composition rule', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('x'.repeat(129)).success).toBe(false);
    expect(passwordSchema.safeParse('alllowercase').success).toBe(true);
  });
  it('normalises phone numbers', () => expect(phoneSchema.parse('+1 (876) 555-0123')).toBe('+18765550123'));
  it('accepts exactly one of productId/quoteId for cart items and rejects extras', () => {
    const id = '0b9b2d1e-5f6a-4c3d-8e7f-1a2b3c4d5e6f';
    expect(addCartItemSchema.safeParse({ productId: id, quantity: 2 }).success).toBe(true);
    expect(addCartItemSchema.safeParse({ quoteId: id }).success).toBe(true);
    expect(addCartItemSchema.safeParse({ productId: id, quoteId: id, quantity: 1 }).success).toBe(false);
    expect(addCartItemSchema.safeParse({ productId: id, quantity: 1, priceJmd: 1 }).success).toBe(false);
  });
  it('rejects a zero inventory adjustment', () => expect(inventoryAdjustSchema.safeParse({ quantityChange: 0 }).success).toBe(false));
});
