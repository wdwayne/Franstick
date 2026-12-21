import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { CategoryDto, Paginated, ProductDto } from '@sticker/shared';
import { LIMITS, formatJamaica, formatJmd } from '@sticker/shared';
import { Alert, Async, Badge, ConfirmButton, ErrorAlert, Pagination, Select, StickerImage, TextArea, TextField, fieldErrors } from '../../components/ui';
import { api, qs } from '../../lib/api';

export function AdminProducts() {
  const [f, setF] = useState({ q: '', isActive: '', page: 1 });
  const q = useQuery({
    queryKey: ['admin', 'products', f],
    queryFn: () => api.get<Paginated<ProductDto>>(`/admin/products${qs(f)}`),
    placeholderData: (p) => p,
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-black">Products</h1>
        <Link className="btn-primary" to="/admin/products/new">
          Add product
        </Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} />
        <Select label="Visibility" value={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.value, page: 1 })}>
          <option value="">All</option>
          <option value="true">Active</option>
          <option value="false">Hidden</option>
        </Select>
      </div>
      <Async q={q}>
        <div className="sticker overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b-2 border-ink">
              <tr>
                <th className="p-3">Product</th>
                <th>Category</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.items.map((p) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="flex items-center gap-2 p-3">
                    <StickerImage src={p.images[0]?.url} alt="" className="size-10 rounded border-2 border-ink" />
                    <Link className="font-bold underline" to={`/admin/products/${p.id}`}>
                      {p.name}
                    </Link>
                  </td>
                  <td>{p.category.name}</td>
                  <td>{formatJmd(p.priceJmd)}</td>
                  <td className={p.stockQuantity! <= 5 ? 'font-black text-berry' : ''}>{p.stockQuantity}</td>
                  <td>
                    <Badge status={p.isActive ? 'SENT' : 'SKIPPED'} label={p.isActive ? 'Active' : 'Hidden'} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={f.page} totalPages={q.data?.totalPages ?? 1} onChange={(page) => setF({ ...f, page })} />
      </Async>
    </div>
  );
}

export function AdminProductForm() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const nav = useNavigate();
  const qc = useQueryClient();
  const cats = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: async () => (await api.get<{ categories: CategoryDto[] }>('/admin/categories')).categories,
  });
  const prod = useQuery({
    queryKey: ['admin', 'product', id],
    enabled: !isNew,
    queryFn: async () => (await api.get<{ product: ProductDto }>(`/admin/products/${id}`)).product,
  });
  const [f, setF] = useState({ name: '', description: '', priceJmd: '', categoryId: '', stockQuantity: '0' });
  useEffect(() => {
    const p = prod.data;
    if (p) setF({ name: p.name, description: p.description, priceJmd: String(p.priceJmd), categoryId: p.category.id, stockQuantity: '0' });
  }, [prod.data]);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin'] });
  };

  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name, description: f.description, priceJmd: Number(f.priceJmd), categoryId: f.categoryId };
      return isNew
        ? api.post<{ product: ProductDto }>('/admin/products', { ...body, stockQuantity: Number(f.stockQuantity) })
        : api.patch<{ product: ProductDto }>(`/admin/products/${id}`, body);
    },
    onSuccess: ({ product }) => {
      refresh();
      if (isNew) nav(`/admin/products/${product.id}`, { replace: true });
    },
  });
  const toggle = useMutation({ mutationFn: (isActive: boolean) => api.patch(`/admin/products/${id}/status`, { isActive }), onSuccess: refresh });
  const upload = useMutation({
    mutationFn: (files: File[]) => {
      const fd = new FormData();
      files.forEach((x) => fd.append('images', x));
      return api.upload(`/admin/products/${id}/images`, fd);
    },
    onSuccess: refresh,
  });
  const rmImg = useMutation({ mutationFn: (imageId: string) => api.del(`/admin/products/${id}/images/${imageId}`), onSuccess: refresh });
  const fe = fieldErrors(save.error);
  const p = prod.data;

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-3xl font-black">{isNew ? 'Add product' : 'Edit product'}</h1>
      <Async q={{ isLoading: cats.isLoading || (!isNew && prod.isLoading), error: cats.error ?? prod.error }}>
        <form
          className="sticker space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <TextField label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={fe.name} />
          <TextArea label="Description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} error={fe.description} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Price (JMD)"
              type="number"
              min={0}
              step={1}
              required
              value={f.priceJmd}
              onChange={(e) => setF({ ...f, priceJmd: e.target.value })}
              error={fe.priceJmd}
            />
            <Select label="Category" required value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })} error={fe.categoryId}>
              <option value="">Choose…</option>
              {cats.data
                ?.filter((c) => c.isActive || c.id === f.categoryId)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </Select>
          </div>
          {isNew && (
            <TextField
              label="Initial stock"
              type="number"
              min={0}
              step={1}
              value={f.stockQuantity}
              onChange={(e) => setF({ ...f, stockQuantity: e.target.value })}
            />
          )}
          {save.error && !Object.keys(fe).length && <ErrorAlert error={save.error} />}
          {save.isSuccess && !isNew && <Alert kind="success">Saved.</Alert>}
          <button className="btn-primary" disabled={save.isPending}>
            {isNew ? 'Create product' : 'Save changes'}
          </button>
        </form>

        {p && (
          <>
            <section className="sticker space-y-3 p-5">
              <h2 className="font-black">Visibility</h2>
              <p className="text-sm">{p.isActive ? 'Visible in the shop.' : 'Hidden: customers cannot see or buy this product.'}</p>
              {p.isActive ? (
                <ConfirmButton confirmText="Hide from customers?" onConfirm={() => toggle.mutate(false)}>
                  Hide product
                </ConfirmButton>
              ) : (
                <button className="btn-primary" onClick={() => toggle.mutate(true)}>
                  Show product
                </button>
              )}
            </section>

            <section className="sticker space-y-3 p-5">
              <h2 className="font-black">
                Images ({p.images.length}/{LIMITS.productImages.maxCount})
              </h2>
              <ul className="flex flex-wrap gap-3">
                {p.images.map((im) => (
                  <li key={im.id} className="text-center">
                    <img src={im.url} alt={im.alt} className="size-24 rounded-lg border-2 border-ink object-cover" />
                    <ConfirmButton className="text-xs font-bold text-berry underline" confirmText="Delete?" onConfirm={() => rmImg.mutate(im.id)}>
                      Delete
                    </ConfirmButton>
                  </li>
                ))}
              </ul>
              {p.images.length < LIMITS.productImages.maxCount && (
                <div>
                  <label className="label" htmlFor="up">
                    Add images (PNG/JPG, 5 MB max each)
                  </label>
                  <input
                    id="up"
                    type="file"
                    multiple
                    accept="image/png,image/jpeg"
                    className="input"
                    disabled={upload.isPending}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      if (files.length) upload.mutate(files);
                      e.target.value = '';
                    }}
                  />
                </div>
              )}
              <ErrorAlert error={upload.error ?? rmImg.error ?? toggle.error} />
            </section>
            <Inventory product={p} onChange={refresh} />
          </>
        )}
      </Async>
    </div>
  );
}

function Inventory({ product, onChange }: { product: ProductDto; onChange: () => void }) {
  const [delta, setDelta] = useState('');
  const [note, setNote] = useState('');
  const key = useState(() => crypto.randomUUID())[0]; // retried submits of the SAME form never double-apply
  const [k, setK] = useState(key);
  const hist = useQuery({
    queryKey: ['admin', 'inventory', product.id, product.stockQuantity],
    queryFn: async () =>
      (
        await api.get<{ movements: { id: string; quantityChange: number; reason: string; note: string | null; actor: string | null; createdAt: string }[] }>(
          `/admin/products/${product.id}/inventory`,
        )
      ).movements,
  });
  const adj = useMutation({
    mutationFn: () =>
      api.patch(`/admin/products/${product.id}/inventory`, { quantityChange: Number(delta), note: note || undefined }, { 'Idempotency-Key': k }),
    onSuccess: () => {
      setDelta('');
      setNote('');
      setK(crypto.randomUUID());
      onChange();
    },
  });
  const fe = fieldErrors(adj.error);
  return (
    <section className="sticker space-y-3 p-5">
      <h2 className="font-black">
        Stock: <span className="text-2xl">{product.stockQuantity}</span>
      </h2>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          adj.mutate();
        }}
      >
        <div className="w-40">
          <TextField
            label="Change (+/−)"
            type="number"
            step={1}
            required
            value={delta}
            onChange={(e) => setDelta(e.target.value)}
            error={fe.quantityChange}
            hint="e.g. 20 or -3"
          />
        </div>
        <div className="min-w-48 flex-1">
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button className="btn-primary" disabled={adj.isPending || !delta || Number(delta) === 0}>
          Adjust
        </button>
      </form>
      {adj.error && !fe.quantityChange && <ErrorAlert error={adj.error} />}
      <details>
        <summary className="cursor-pointer text-sm font-bold">Stock history</summary>
        <ul className="mt-2 divide-y text-sm">
          {hist.data?.map((m) => (
            <li key={m.id} className="py-1">
              <b className={m.quantityChange < 0 ? 'text-berry' : 'text-brand'}>
                {m.quantityChange > 0 ? '+' : ''}
                {m.quantityChange}
              </b>{' '}
              · {m.reason.replaceAll('_', ' ').toLowerCase()} · {formatJamaica(m.createdAt)}
              {m.actor && ` · ${m.actor}`}
              {m.note && ` — ${m.note}`}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function AdminCategories() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: async () => (await api.get<{ categories: (CategoryDto & { productCount: number })[] }>('/admin/categories')).categories,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'categories'] });
    void qc.invalidateQueries({ queryKey: ['categories'] });
  };
  const add = useMutation({
    mutationFn: () => api.post('/admin/categories', { name }),
    onSuccess: () => {
      setName('');
      refresh();
    },
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) => api.patch(`/admin/categories/${v.id}`, { isActive: v.isActive }),
    onSuccess: refresh,
  });
  const fe = fieldErrors(add.error);
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-3xl font-black">Categories</h1>
      <form
        className="sticker flex items-end gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <div className="flex-1">
          <TextField label="New category" required value={name} onChange={(e) => setName(e.target.value)} error={fe.name} />
        </div>
        <button className="btn-primary" disabled={add.isPending}>
          Add
        </button>
      </form>
      {add.error && !fe.name && <ErrorAlert error={add.error} />}
      <Async q={q}>
        <ul className="sticker divide-y">
          {q.data?.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 p-3">
              <span>
                <b>{c.name}</b>{' '}
                <span className="text-xs text-neutral-600">
                  {c.productCount} product{c.productCount === 1 ? '' : 's'}
                </span>
              </span>
              <button className="btn-ghost !py-1" onClick={() => patch.mutate({ id: c.id, isActive: !c.isActive })}>
                {c.isActive ? 'Hide' : 'Show'}
              </button>
            </li>
          ))}
        </ul>
      </Async>
    </div>
  );
}
