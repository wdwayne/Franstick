export const ORDER_LABEL: Record<string, string> = {
  PROCESSING: 'Processing',
  PREPARING: 'Preparing',
  DISPATCHED: 'Dispatched',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
export const REQUEST_LABEL: Record<string, string> = {
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  REJECTED: 'Rejected',
  QUOTE_ISSUED: 'Quote ready',
  QUOTE_ACCEPTED: 'Quote accepted',
  QUOTE_DECLINED: 'Quote declined',
  QUOTE_EXPIRED: 'Quote expired',
  ORDERED: 'Ordered',
};
export const CART_ISSUE: Record<string, string> = {
  PRODUCT_UNAVAILABLE: 'No longer available',
  INSUFFICIENT_STOCK: 'Not enough stock',
  QUOTE_EXPIRED: 'Quote expired',
  QUOTE_NOT_ACCEPTABLE: 'Quote not available',
  QUOTE_ALREADY_PURCHASED: 'Already purchased',
};
const TONE: Record<string, string> = {
  PROCESSING: 'bg-accent/60',
  PREPARING: 'bg-sky-100',
  DISPATCHED: 'bg-violet-100',
  DELIVERED: 'bg-brand-light',
  CANCELLED: 'bg-neutral-200',
  SUBMITTED: 'bg-accent/60',
  UNDER_REVIEW: 'bg-sky-100',
  REJECTED: 'bg-neutral-200',
  QUOTE_ISSUED: 'bg-violet-100',
  QUOTE_ACCEPTED: 'bg-brand-light',
  QUOTE_DECLINED: 'bg-neutral-200',
  QUOTE_EXPIRED: 'bg-red-100',
  ORDERED: 'bg-brand-light',
  SENT: 'bg-brand-light',
  FAILED: 'bg-red-100',
  PENDING: 'bg-accent/60',
  SKIPPED: 'bg-neutral-200',
  ACCEPTED: 'bg-brand-light',
  REVOKED: 'bg-neutral-200',
  EXPIRED: 'bg-red-100',
};
export const tone = (s: string) => TONE[s] ?? 'bg-neutral-100';
