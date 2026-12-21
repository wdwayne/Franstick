import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CartDto, CartItemDto, Paginated, ProductDto } from '@sticker/shared';
import { api } from './api';
import { useAuth } from './auth';
import { guestCart, useGuestLines } from './guestCart';

/**
 * One cart API for both worlds: guests use localStorage, signed-in customers use the server cart.
 * Components never need to know which one they are talking to.
 */
export function useCart() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const isCustomer = user?.role === 'CUSTOMER';
  const guestLines = useGuestLines();
  const ids = guestLines.map((l) => l.productId).join(',');

  const server = useQuery({ queryKey: ['cart'], enabled: isCustomer, queryFn: async () => (await api.get<{ cart: CartDto }>('/cart')).cart });
  const guestProducts = useQuery({
    queryKey: ['guest-products', ids],
    enabled: !user && ids.length > 0,
    queryFn: async () => (await api.get<Paginated<ProductDto>>(`/products?ids=${ids}&pageSize=50`)).items,
  });

  const setServer = (cart: CartDto) => qc.setQueryData(['cart'], cart);
  const add = useMutation({
    mutationFn: async (v: { productId: string; quantity: number; max?: number }) => {
      if (isCustomer) return setServer((await api.post<{ cart: CartDto }>('/cart/items', { productId: v.productId, quantity: v.quantity })).cart);
      guestCart.add(v.productId, v.quantity, v.max);
    },
  });
  const addQuote = useMutation({ mutationFn: async (quoteId: string) => setServer((await api.post<{ cart: CartDto }>('/cart/items', { quoteId })).cart) });
  const setQty = useMutation({
    mutationFn: async (v: { item: CartItemDto; quantity: number }) => {
      if (isCustomer) return setServer((await api.patch<{ cart: CartDto }>(`/cart/items/${v.item.id}`, { quantity: v.quantity })).cart);
      guestCart.set(v.item.productId!, v.quantity);
    },
  });
  const remove = useMutation({
    mutationFn: async (item: CartItemDto) => {
      if (isCustomer) return setServer((await api.del<{ cart: CartDto }>(`/cart/items/${item.id}`)).cart);
      guestCart.remove(item.productId!);
    },
  });

  let cart: CartDto | undefined = server.data;
  if (!user) {
    const byId = new Map((guestProducts.data ?? []).map((p) => [p.id, p]));
    const items: CartItemDto[] = guestLines.map((l) => {
      const p = byId.get(l.productId);
      return {
        id: l.productId,
        type: 'PRODUCT',
        productId: l.productId,
        name: p?.name ?? 'Unavailable product',
        imageUrl: p?.images[0]?.url ?? null,
        unitPriceJmd: p?.priceJmd ?? 0,
        quantity: l.quantity,
        lineTotalJmd: (p?.priceJmd ?? 0) * l.quantity,
        available: !!p && p.inStock,
        issue: !p ? 'PRODUCT_UNAVAILABLE' : p.inStock ? undefined : 'INSUFFICIENT_STOCK',
      };
    });
    cart = {
      id: 'guest',
      items,
      subtotalJmd: items.filter((i) => i.available).reduce((s, i) => s + i.lineTotalJmd, 0),
      hasIssues: items.some((i) => !i.available),
    };
  }
  const count = isCustomer ? (server.data?.items.reduce((s, i) => s + i.quantity, 0) ?? 0) : guestLines.reduce((s, l) => s + l.quantity, 0);
  return { cart, count, isCustomer, loading: isCustomer ? server.isLoading : guestProducts.isLoading, add, addQuote, setQty, remove };
}
