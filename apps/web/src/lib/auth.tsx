import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import type { CartAdjustment, CartMergeDto, UserDto } from '@sticker/shared';
import { ApiError, api } from './api';
import { guestCart } from './guestCart';

interface AuthCtx {
  user: UserDto | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<UserDto>;
  logout: () => Promise<void>;
  refresh: () => Promise<unknown>;
  mergeNotice: CartAdjustment[];
  clearMergeNotice: () => void;
}
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [mergeNotice, setMergeNotice] = useState<CartAdjustment[]>([]);
  const me = useQuery({
    queryKey: ['me'],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return (await api.get<{ user: UserDto }>('/auth/me')).user;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
  });

  const login = useCallback(
    async (email: string, password: string) => {
      const { user } = await api.post<{ user: UserDto }>('/auth/login', { email, password });
      // CART-07: fold the guest cart into the account cart, then drop the local copy.
      const items = guestCart.items();
      if (user.role === 'CUSTOMER' && items.length) {
        try {
          const res = await api.post<CartMergeDto>('/cart/merge', { items });
          setMergeNotice(res.adjustments);
          guestCart.clear();
        } catch {
          /* keep the guest cart so nothing is lost; the customer can retry from the cart page */
        }
      }
      qc.setQueryData(['me'], user);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      return user;
    },
    [qc],
  );

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    qc.setQueryData(['me'], null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  }, [qc]);

  return (
    <Ctx.Provider
      value={{
        user: me.data ?? null,
        loading: me.isLoading,
        login,
        logout,
        refresh: () => qc.invalidateQueries({ queryKey: ['me'] }),
        mergeNotice,
        clearMergeNotice: () => setMergeNotice([]),
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
}
