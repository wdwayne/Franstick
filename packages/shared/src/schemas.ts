import { z } from 'zod';
import { LIMITS, ORDER_STATUSES, REQUEST_STATUSES } from './constants';

export const normalizeEmail = (e: string) => e.normalize('NFKC').trim().toLowerCase();

export const emailSchema = z.string().trim().max(254).pipe(z.email('Enter a valid email address')).transform(normalizeEmail);

/** AUTH-08: 8-128 chars, no composition rules. (Common-password check is server-side.) */
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password must be at most 128 characters');

export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+?[0-9]{7,15}$/, 'Enter a valid phone number'));

export const nameSchema = z.string().trim().min(2, 'Enter your full name').max(100);
export const uuid = z.uuid();

export const registerSchema = z.strictObject({ name: nameSchema, email: emailSchema, phone: phoneSchema, password: passwordSchema });
export const loginSchema = z.strictObject({ email: emailSchema, password: z.string().min(1).max(128) });
export const tokenSchema = z.strictObject({ token: z.string().min(20).max(200) });
export const emailOnlySchema = z.strictObject({ email: emailSchema });
export const resetPasswordSchema = z.strictObject({ token: z.string().min(20).max(200), password: passwordSchema });
export const updateProfileSchema = z
  .strictObject({ name: nameSchema.optional(), phone: phoneSchema.optional(), email: emailSchema.optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const changePasswordSchema = z.strictObject({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema });
export const deleteAccountSchema = z.strictObject({ password: z.string().min(1).max(128) });

const pageField = z.coerce.number().int().min(1).default(1);
const pageSizeField = z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault);
export const paginationSchema = z.object({ page: pageField, pageSize: pageSizeField });

export const productQuerySchema = paginationSchema.extend({
  q: z.string().trim().max(100).optional(),
  categoryId: uuid.optional(),
  sort: z.enum(['price_asc', 'price_desc', 'newest']).default('newest'),
  ids: z.string().optional(), // comma-separated, used by the guest cart
});

export const quantitySchema = z.number().int().min(1).max(LIMITS.maxLineQuantity);
export const addCartItemSchema = z.union([z.strictObject({ productId: uuid, quantity: quantitySchema }), z.strictObject({ quoteId: uuid })]);
export const updateCartItemSchema = z.strictObject({ quantity: quantitySchema });
export const mergeCartSchema = z.strictObject({
  items: z.array(z.strictObject({ productId: uuid, quantity: quantitySchema })).max(LIMITS.guestMergeMaxItems),
});
export const checkoutSchema = z.strictObject({ deliveryLocationId: uuid });

export const customRequestBodySchema = z.object({
  description: z.string().trim().min(10, 'Describe your sticker in at least 10 characters').max(LIMITS.descriptionMax),
});
export const issueQuoteSchema = z.strictObject({ amountJmd: z.number().int().min(1).max(LIMITS.maxPriceJmd) });
export const requestActionSchema = z.strictObject({ action: z.enum(['start_review', 'reject', 'reopen']) });

export const orderStatusSchema = z.strictObject({ newStatus: z.enum(ORDER_STATUSES), note: z.string().trim().max(500).optional() });
export const adminOrdersQuerySchema = paginationSchema.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  q: z.string().trim().max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export const adminRequestsQuerySchema = paginationSchema.extend({ status: z.enum(REQUEST_STATUSES).optional() });

export const productInputSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).default(''),
  priceJmd: z.number().int().min(0).max(LIMITS.maxPriceJmd),
  categoryId: uuid,
});
export const productCreateSchema = productInputSchema.extend({ stockQuantity: z.number().int().min(0).max(1_000_000).default(0) });
export const productUpdateSchema = productInputSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const productStatusSchema = z.strictObject({ isActive: z.boolean() });
export const inventoryAdjustSchema = z.strictObject({
  quantityChange: z
    .number()
    .int()
    .refine((n) => n !== 0, 'Adjustment must be non-zero')
    .refine((n) => Math.abs(n) <= 1_000_000),
  reason: z.literal('ADMIN_ADJUSTMENT').default('ADMIN_ADJUSTMENT'),
  note: z.string().trim().max(300).optional(),
});
export const categorySchema = z.strictObject({ name: z.string().trim().min(2).max(60), isActive: z.boolean().optional() });
export const invitationSchema = z.strictObject({ email: emailSchema });
export const acceptInvitationSchema = z.strictObject({
  token: z.string().min(20).max(200),
  name: nameSchema.optional(),
  phone: phoneSchema.optional(),
  password: passwordSchema.optional(),
});
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/, 'Idempotency-Key must be 8-128 URL-safe characters');
