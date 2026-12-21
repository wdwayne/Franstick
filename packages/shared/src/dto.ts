/** Response DTOs: the contract between API presenters and the web client. */
import type { OrderStatus, QuoteStatus, RequestStatus } from './constants';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}
export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface UserDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'CUSTOMER' | 'ADMIN';
  isVerified: boolean;
  pendingEmail?: string | null;
}
export interface CategoryDto {
  id: string;
  name: string;
  isActive?: boolean;
}
export interface ProductImageDto {
  id: string;
  url: string;
  alt: string;
}
export interface ProductDto {
  id: string;
  name: string;
  description: string;
  priceJmd: number;
  category: CategoryDto;
  images: ProductImageDto[];
  inStock: boolean;
  isActive?: boolean;
  stockQuantity?: number;
  createdAt: string;
}
export interface DeliveryLocationDto {
  id: string;
  name: string;
  deliveryFeeJmd: number;
}

export type CartIssue = 'PRODUCT_UNAVAILABLE' | 'INSUFFICIENT_STOCK' | 'QUOTE_EXPIRED' | 'QUOTE_NOT_ACCEPTABLE' | 'QUOTE_ALREADY_PURCHASED';
export interface CartItemDto {
  id: string;
  type: 'PRODUCT' | 'QUOTE';
  productId?: string;
  quoteId?: string;
  name: string;
  imageUrl?: string | null;
  unitPriceJmd: number;
  quantity: number;
  lineTotalJmd: number;
  available: boolean;
  issue?: CartIssue;
  availableQuantity?: number;
  checkoutExpiresAt?: string | null;
}
export interface CartDto {
  id: string;
  items: CartItemDto[];
  subtotalJmd: number;
  hasIssues: boolean;
}
export interface CartAdjustment {
  productId: string;
  name?: string;
  requested: number;
  applied: number;
  reason: 'STOCK_LIMIT' | 'UNAVAILABLE';
}
export interface CartMergeDto {
  cart: CartDto;
  adjustments: CartAdjustment[];
}

export interface QuoteDto {
  id: string;
  requestId: string;
  amountJmd: number;
  status: QuoteStatus;
  issuedAt: string;
  expiresAt: string;
  decisionAt: string | null;
  acceptedCheckoutExpiresAt: string | null;
  inCart?: boolean;
}
export interface CustomRequestDto {
  id: string;
  description: string;
  status: RequestStatus;
  submittedAt: string;
  updatedAt: string;
  images: { id: string; url: string }[];
  quotes: QuoteDto[];
  activeQuote: QuoteDto | null;
  customer?: { id: string; name: string; email: string; phone: string };
}

export interface OrderItemDto {
  id: string;
  type: 'PRODUCT' | 'QUOTE';
  name: string;
  unitPriceJmd: number;
  quantity: number;
  lineTotalJmd: number;
  productId?: string | null;
  quoteId?: string | null;
}
export interface OrderHistoryDto {
  oldStatus: OrderStatus | null;
  newStatus: OrderStatus;
  note: string | null;
  changedAt: string;
  actor: string | null;
}
export interface OrderDto {
  id: string;
  reference: string;
  status: OrderStatus;
  paymentMethod: 'COD';
  deliveryLocationName: string;
  subtotalJmd: number;
  deliveryFeeJmd: number;
  totalJmd: number;
  createdAt: string;
  cancelledAt: string | null;
  items: OrderItemDto[];
  history: OrderHistoryDto[];
  canCancel: boolean;
  customer?: { id: string; name: string; email: string; phone: string };
}
export interface NotificationDto {
  id: string;
  recipient: string;
  template: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  attempts: number;
  providerMessageId: string | null;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  nextAttemptAt: string | null;
}
