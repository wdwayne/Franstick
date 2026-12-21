/** Business constants shared by API and web. Mirrors SEP-FS-001 §3 and §5. */
export const ORDER_STATUSES = ['PROCESSING', 'PREPARING', 'DISPATCHED', 'DELIVERED', 'CANCELLED'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** ORD-16: the only permitted transitions. Delivered and Cancelled are terminal. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PROCESSING: ['PREPARING', 'CANCELLED'],
  PREPARING: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};
/** ORD-17: customers may cancel only in these statuses. */
export const CUSTOMER_CANCELLABLE: readonly OrderStatus[] = ['PROCESSING', 'PREPARING'];

export const REQUEST_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'REJECTED',
  'QUOTE_ISSUED',
  'QUOTE_ACCEPTED',
  'QUOTE_DECLINED',
  'QUOTE_EXPIRED',
  'ORDERED',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const QUOTE_STATUSES = ['ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'SUPERSEDED', 'PURCHASED'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const PAYMENT_METHOD = 'COD' as const;
export const QUOTE_VALID_DAYS = 7;
export const CHECKOUT_WINDOW_DAYS = 7;
export const VERIFICATION_TOKEN_HOURS = 24;
export const RESET_TOKEN_MINUTES = 60;
export const ADMIN_INVITE_HOURS = 48;

export const LIMITS = {
  productImages: { maxCount: 5, maxBytes: 5 * 1024 * 1024 },
  requestImages: { maxCount: 3, maxBytes: 10 * 1024 * 1024 },
  pageSizeDefault: 20,
  pageSizeMax: 100,
  maxLineQuantity: 99,
  maxPriceJmd: 10_000_000,
  descriptionMax: 2000,
  guestMergeMaxItems: 50,
} as const;

export const MS_PER_DAY = 86_400_000;
export const JAMAICA_TZ = 'America/Jamaica'; // UTC-5, no daylight saving
