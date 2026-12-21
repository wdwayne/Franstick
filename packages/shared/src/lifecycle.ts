import { CHECKOUT_WINDOW_DAYS, CUSTOMER_CANCELLABLE, MS_PER_DAY, ORDER_TRANSITIONS, QUOTE_VALID_DAYS } from './constants';
import type { OrderStatus, QuoteStatus } from './constants';

export const canTransition = (from: OrderStatus, to: OrderStatus) => ORDER_TRANSITIONS[from].includes(to);
export const customerCanCancel = (s: OrderStatus) => CUSTOMER_CANCELLABLE.includes(s);

export const addDays = (d: Date, days: number) => new Date(d.getTime() + days * MS_PER_DAY);
export const quoteExpiry = (issuedAt: Date) => addDays(issuedAt, QUOTE_VALID_DAYS);
export const checkoutExpiry = (acceptedAt: Date) => addDays(acceptedAt, CHECKOUT_WINDOW_DAYS);

export interface QuoteTimes {
  status: QuoteStatus;
  expiresAt: Date;
  acceptedCheckoutExpiresAt: Date | null;
}

/**
 * Expiry is evaluated at read/action time (TD §5.4) so correctness never depends on a scheduled job.
 * A quote at exactly its expiry instant counts as expired.
 */
export function effectiveQuoteStatus(q: QuoteTimes, now: Date): QuoteStatus {
  if (q.status === 'ISSUED' && now >= q.expiresAt) return 'EXPIRED';
  if (q.status === 'ACCEPTED' && q.acceptedCheckoutExpiresAt && now >= q.acceptedCheckoutExpiresAt) return 'EXPIRED';
  return q.status;
}
