import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { CategoryDto, Paginated, ProductDto } from '@sticker/shared';
import { formatJmd } from '@sticker/shared';
import { Async, Pagination, StickerImage } from '../components/ui';
import { api, qs } from '../lib/api';
import { useCart } from '../lib/cart';

function ProductCard({ p }: { p: ProductDto }) {
  const { add } = useCart();
  const [added, setAdded] = useState(false);
  const [err, setErr] = useState('');
  return (
    <li className="sticker flex flex-col overflow-hidden">
      <Link to={`/products/${p.id}`} className="block border-b-2 border-ink">
        <StickerImage src={p.images[0]?.url} alt={p.images[0]?.alt ?? p.name} className="aspect-square w-full" />
      </Link>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <Link to={`/products/${p.id}`} className="font-bold hover:underline">
          {p.name}
        </Link>
        <p className="text-xs text-neutral-600">{p.category.name}</p>
        <div className="mt-auto flex items-center justify-between">
          <span className="text-lg font-black">{formatJmd(p.priceJmd)}</span>
          {p.inStock ? (
            <button
              className="btn-primary"
              disabled={add.isPending}
              onClick={() =>
                add.mutate(
                  { productId: p.id, quantity: 1 },
                  {
                    onSuccess: () => {
                      setErr('');
                      setAdded(true);
                      setTimeout(() => setAdded(false), 1500);
                    },
                    onError: (e) => setErr(e.message),
                  },
                )
              }
            >
              {added ? (
                'Added ✓'
              ) : (
                <>
                  Add<span className="sr-only"> {p.name} to cart</span>
                </>
              )}
            </button>
          ) : (
            <span className="rounded-full border-2 border-ink bg-neutral-200 px-2 py-1 text-xs font-bold">Out of stock</span>
          )}
        </div>
        <p role="status" className="text-xs font-semibold text-berry">
          {err}
        </p>
      </div>
    </li>
  );
}

export default function Catalogue() {
  const [sp, setSp] = useSearchParams();
  const page = Number(sp.get('page') ?? 1);
  const q = sp.get('q') ?? '';
  const categoryId = sp.get('categoryId') ?? '';
  const sort = sp.get('sort') ?? 'newest';
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp);
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    setSp(n);
  };

  const cats = useQuery({ queryKey: ['categories'], queryFn: async () => (await api.get<{ categories: CategoryDto[] }>('/categories')).categories });
  const products = useQuery({
    queryKey: ['products', page, q, categoryId, sort],
    queryFn: () => api.get<Paginated<ProductDto>>(`/products${qs({ page, q, categoryId, sort })}`),
    placeholderData: (prev) => prev,
  });

  return (
    <div>
      <section className="sticker mb-8 bg-accent p-6 md:p-10">
        <h1 className="text-4xl font-black tracking-tight md:text-5xl">Stick it. Jamaican style.</h1>
        <p className="mt-2 max-w-xl text-lg">
          Waterproof die-cut vinyl stickers, made in Jamaica. Can’t find yours?{' '}
          <Link to="/custom-requests/new" className="font-bold underline">
            Request a custom sticker
          </Link>{' '}
          and we’ll send you a fixed price.
        </p>
      </section>

      <form role="search" onSubmit={(e) => e.preventDefault()} className="mb-6 grid gap-3 sm:grid-cols-[1fr_200px_200px]">
        <div>
          <label className="label" htmlFor="q">
            Search
          </label>
          <input id="q" className="input" type="search" defaultValue={q} placeholder="e.g. palm, jerk…" onChange={(e) => set('q', e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="cat">
            Category
          </label>
          <select id="cat" className="input" value={categoryId} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">All categories</option>
            {cats.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="sort">
            Sort by
          </label>
          <select id="sort" className="input" value={sort} onChange={(e) => set('sort', e.target.value)}>
            <option value="newest">Newest</option>
            <option value="price_asc">Price: low to high</option>
            <option value="price_desc">Price: high to low</option>
          </select>
        </div>
      </form>

      <Async q={products}>
        {products.data && products.data.items.length === 0 ? (
          <p className="sticker p-8 text-center">
            No stickers match that search. Try a different word, or{' '}
            <Link className="font-bold underline" to="/custom-requests/new">
              request a custom design
            </Link>
            .
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-neutral-600" role="status">
              {products.data?.total} sticker{products.data?.total === 1 ? '' : 's'}
            </p>
            <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
              {products.data?.items.map((p) => (
                <ProductCard key={p.id} p={p} />
              ))}
            </ul>
            <Pagination page={page} totalPages={products.data?.totalPages ?? 1} onChange={(n) => set('page', String(n))} />
          </>
        )}
      </Async>
    </div>
  );
}
