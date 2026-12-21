import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { ProductDto } from '@sticker/shared';
import { formatJmd, LIMITS } from '@sticker/shared';
import { Alert, Async, ErrorAlert, StickerImage } from '../components/ui';
import { api } from '../lib/api';
import { useCart } from '../lib/cart';

export default function ProductDetail() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['product', id], queryFn: async () => (await api.get<{ product: ProductDto }>(`/products/${id}`)).product, retry: false });
  const { add } = useCart();
  const [qty, setQty] = useState(1);
  const [img, setImg] = useState(0);
  const [done, setDone] = useState(false);
  const p = q.data;
  if (q.error && (q.error as { status?: number }).status === 404)
    return (
      <Alert kind="info">
        This sticker isn’t available any more.{' '}
        <Link className="font-bold underline" to="/">
          Back to the shop
        </Link>
      </Alert>
    );
  return (
    <Async q={q}>
      {p && (
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <div className="sticker overflow-hidden">
              <StickerImage src={p.images[img]?.url} alt={p.images[img]?.alt ?? p.name} className="aspect-square w-full" />
            </div>
            {p.images.length > 1 && (
              <ul className="mt-3 flex gap-2">
                {p.images.map((im, i) => (
                  <li key={im.id}>
                    <button
                      onClick={() => setImg(i)}
                      aria-label={`Show photo ${i + 1}`}
                      aria-pressed={i === img}
                      className={`overflow-hidden rounded-lg border-2 ${i === img ? 'border-ink' : 'border-transparent'}`}
                    >
                      <img src={im.url} alt="" className="size-16 object-cover" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="text-sm text-neutral-600">{p.category.name}</p>
            <h1 className="text-3xl font-black">{p.name}</h1>
            <p className="my-3 text-3xl font-black">{formatJmd(p.priceJmd)}</p>
            <p className="whitespace-pre-line">{p.description}</p>
            <p className="mt-4 text-sm font-bold">
              {p.inStock ? <span className="text-brand">● In stock</span> : <span className="text-berry">● Out of stock</span>}
            </p>
            {p.inStock && (
              <div className="mt-4 flex items-end gap-3">
                <div>
                  <label htmlFor="qty" className="label">
                    Quantity
                  </label>
                  <input
                    id="qty"
                    type="number"
                    min={1}
                    max={LIMITS.maxLineQuantity}
                    value={qty}
                    onChange={(e) => setQty(Math.max(1, Math.min(LIMITS.maxLineQuantity, Number(e.target.value) || 1)))}
                    className="input w-24"
                  />
                </div>
                <button
                  className="btn-primary"
                  disabled={add.isPending}
                  onClick={() => add.mutate({ productId: p.id, quantity: qty }, { onSuccess: () => setDone(true) })}
                >
                  Add to cart
                </button>
              </div>
            )}
            <div className="mt-3 space-y-2">
              <ErrorAlert error={add.error} />
              {done && !add.error && (
                <Alert kind="success">
                  Added to your cart.{' '}
                  <Link to="/cart" className="font-bold underline">
                    View cart
                  </Link>
                </Alert>
              )}
            </div>
          </div>
        </div>
      )}
    </Async>
  );
}
