import { JAMAICA_TZ } from './constants';

/** All money is integer JMD. */
export const formatJmd = (n: number) => `J$${n.toLocaleString('en-JM')}`;

export function formatJamaica(iso: string | Date, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }) {
  return new Intl.DateTimeFormat('en-JM', { timeZone: JAMAICA_TZ, ...opts }).format(new Date(iso));
}

/** Integer-only order maths (BR-10). Throws on non-integer input so float bugs fail loudly. */
export function computeTotals(lines: { unitPriceJmd: number; quantity: number; kind: 'PRODUCT' | 'QUOTE' }[], deliveryFeeJmd: number) {
  let productSubtotal = 0;
  let quoteSubtotal = 0;
  for (const l of lines) {
    if (!Number.isInteger(l.unitPriceJmd) || !Number.isInteger(l.quantity) || l.unitPriceJmd < 0 || l.quantity < 1) {
      throw new Error('Invalid line: money and quantities must be whole numbers');
    }
    const total = l.unitPriceJmd * l.quantity;
    if (l.kind === 'PRODUCT') productSubtotal += total;
    else quoteSubtotal += total;
  }
  if (!Number.isInteger(deliveryFeeJmd) || deliveryFeeJmd < 0) throw new Error('Invalid delivery fee');
  const subtotal = productSubtotal + quoteSubtotal;
  return { productSubtotal, quoteSubtotal, subtotal, deliveryFee: deliveryFeeJmd, total: subtotal + deliveryFeeJmd };
}
