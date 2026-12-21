import { useSyncExternalStore } from 'react';
import { LIMITS } from '@sticker/shared';

/** Guest cart (CART-01): only product ids and quantities, never prices - the server re-prices everything on merge. */
export interface GuestLine {
  productId: string;
  quantity: number;
}
const KEY = 'sticker.guestCart.v1';
let cache: GuestLine[] | null = null;
const listeners = new Set<() => void>();

function read(): GuestLine[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    cache = Array.isArray(raw) ? raw.filter((l): l is GuestLine => typeof l?.productId === 'string' && Number.isInteger(l?.quantity) && l.quantity > 0) : [];
  } catch {
    cache = [];
  }
  return cache;
}
function write(next: GuestLine[]) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode: keep in memory only */
  }
  listeners.forEach((l) => l());
}

export const guestCart = {
  items: read,
  add(productId: string, qty: number, max?: number) {
    const cur = read();
    const have = cur.find((l) => l.productId === productId)?.quantity ?? 0;
    const q = Math.min(have + qty, max ?? LIMITS.maxLineQuantity, LIMITS.maxLineQuantity);
    write(have ? cur.map((l) => (l.productId === productId ? { ...l, quantity: q } : l)) : [...cur, { productId, quantity: q }]);
  },
  set(productId: string, quantity: number) {
    write(read().map((l) => (l.productId === productId ? { ...l, quantity } : l)));
  },
  remove(productId: string) {
    write(read().filter((l) => l.productId !== productId));
  },
  clear() {
    write([]);
  },
};
export const useGuestLines = () =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => [],
  );
