import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { DeliveryLocationDto, OrderDto } from '@sticker/shared';
import { formatJmd } from '@sticker/shared';
import { Alert, Async, ErrorAlert, Select } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { useCart } from '../lib/cart';
import { CART_ISSUE } from '../lib/status';

export default function Checkout() {
  const { cart, loading } = useCart();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [locationId, setLocationId] = useState('');
  // One key per checkout attempt. Network retries and double-clicks reuse it (server returns the SAME order);
  // a definitive failure or a changed location mints a new one.
  const key = useRef(crypto.randomUUID());
  const locs = useQuery({
    queryKey: ['locations'],
    queryFn: async () => (await api.get<{ locations: DeliveryLocationDto[] }>('/delivery-locations')).locations,
  });
  const loc = locs.data?.find((l) => l.id === locationId);

  const place = useMutation({
    mutationFn: () => api.post<{ order: OrderDto }>('/orders', { deliveryLocationId: locationId }, { 'Idempotency-Key': key.current }),
    onSuccess: async ({ order }) => {
      await qc.invalidateQueries({ queryKey: ['cart'] });
      nav(`/orders/${order.id}?placed=1`, { replace: true });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) key.current = crypto.randomUUID();
      void qc.invalidateQueries({ queryKey: ['cart'] });
    },
  });
  const err = place.error instanceof ApiError ? place.error : null;
  const subtotal = cart?.subtotalJmd ?? 0;

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-3xl font-black">Checkout</h1>
      <Async q={{ isLoading: loading || locs.isLoading, error: locs.error }}>
        {!cart || cart.items.length === 0 ? (
          <Alert kind="info">
            Your cart is empty.{' '}
            <Link className="font-bold underline" to="/">
              Browse stickers
            </Link>
          </Alert>
        ) : (
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              place.mutate();
            }}
          >
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">Order summary</h2>
              <ul className="divide-y">
                {cart.items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-3 py-2 text-sm">
                    <span>
                      {i.quantity} × {i.name}
                      {i.issue && <b className="ml-2 text-berry">({CART_ISSUE[i.issue]})</b>}
                    </span>
                    <span className="font-bold">{formatJmd(i.lineTotalJmd)}</span>
                  </li>
                ))}
              </ul>
            </section>
            <Select
              label="Delivery location"
              value={locationId}
              required
              onChange={(e) => {
                setLocationId(e.target.value);
                key.current = crypto.randomUUID();
              }}
              error={err?.fields.deliveryLocationId}
            >
              <option value="">Choose where we should deliver…</option>
              {locs.data?.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} — {l.deliveryFeeJmd === 0 ? 'free delivery' : `${formatJmd(l.deliveryFeeJmd)} delivery`}
                </option>
              ))}
            </Select>
            <section className="sticker space-y-1 p-4 text-sm" aria-live="polite">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatJmd(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span>{loc ? (loc.deliveryFeeJmd === 0 ? 'Free' : formatJmd(loc.deliveryFeeJmd)) : '—'}</span>
              </div>
              <div className="flex justify-between border-t-2 border-ink pt-2 text-lg font-black">
                <span>Total</span>
                <span>{loc ? formatJmd(subtotal + loc.deliveryFeeJmd) : '—'}</span>
              </div>
              <p className="pt-1 text-neutral-600">
                Payment: <b>cash on delivery</b>. The final total is confirmed by our server when you place the order.
              </p>
            </section>
            {err && err.code !== 'VALIDATION_ERROR' && (
              <Alert>
                {err.message}{' '}
                {['INSUFFICIENT_STOCK', 'PRODUCT_UNAVAILABLE', 'QUOTE_EXPIRED', 'QUOTE_NOT_ACCEPTABLE'].includes(err.code) && (
                  <Link to="/cart" className="font-bold underline">
                    Review your cart
                  </Link>
                )}
              </Alert>
            )}
            {!err && <ErrorAlert error={place.error} />}
            <button className="btn-primary w-full !py-3 text-base" disabled={!locationId || place.isPending || cart.hasIssues}>
              {place.isPending ? 'Placing order…' : 'Place order'}
            </button>
          </form>
        )}
      </Async>
    </div>
  );
}