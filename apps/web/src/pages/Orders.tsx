import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router';
import type { OrderDto, Paginated } from '@sticker/shared';
import { formatJamaica, formatJmd } from '@sticker/shared';
import { Alert, Async, Badge, ConfirmButton, ErrorAlert, Pagination } from '../components/ui';
import { api } from '../lib/api';
import { ORDER_LABEL } from '../lib/status';
import { useState } from 'react';

export function OrderList() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['orders', page], queryFn: () => api.get<Paginated<OrderDto>>(`/orders?page=${page}`) });
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-3xl font-black">My orders</h1>
      <Async q={q}>
        {q.data?.items.length === 0 ? (
          <div className="sticker p-8 text-center">
            No orders yet.{' '}
            <Link to="/" className="font-bold underline">
              Find a sticker you love
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {q.data?.items.map((o) => (
              <li key={o.id}>
                <Link to={`/orders/${o.id}`} className="sticker flex items-center justify-between gap-3 p-4 hover:bg-accent/20">
                  <div>
                    <p className="font-black">{o.reference}</p>
                    <p className="text-sm text-neutral-600">
                      {formatJamaica(o.createdAt)} · {o.items.length} item{o.items.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  <div className="text-right">
                    <Badge status={o.status} label={ORDER_LABEL[o.status]} />
                    <p className="mt-1 font-bold">{formatJmd(o.totalJmd)}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pagination page={page} totalPages={q.data?.totalPages ?? 1} onChange={setPage} />
      </Async>
    </div>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['order', id], queryFn: async () => (await api.get<{ order: OrderDto }>(`/orders/${id}`)).order, retry: false });
  const cancel = useMutation({
    mutationFn: () => api.post<{ order: OrderDto }>(`/orders/${id}/cancel`),
    onSuccess: ({ order }) => {
      qc.setQueryData(['order', id], order);
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
  });
  const o = q.data;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Async q={q}>
        {o && (
          <>
            {sp.get('placed') && (
              <Alert kind="success">
                <b>Thank you! Your order {o.reference} is placed.</b> A confirmation email is on its way. Please have {formatJmd(o.totalJmd)} ready on delivery.
              </Alert>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-3xl font-black">{o.reference}</h1>
              <Badge status={o.status} label={ORDER_LABEL[o.status]} />
            </div>
            <section className="sticker p-4">
              <ul className="divide-y">
                {o.items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-3 py-2 text-sm">
                    <span>
                      {i.quantity} × {i.name}
                    </span>
                    <span className="font-bold">{formatJmd(i.lineTotalJmd)}</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-3 space-y-1 border-t-2 border-ink pt-3 text-sm">
                <div className="flex justify-between">
                  <dt>Subtotal</dt>
                  <dd>{formatJmd(o.subtotalJmd)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Delivery to {o.deliveryLocationName}</dt>
                  <dd>{o.deliveryFeeJmd === 0 ? 'Free' : formatJmd(o.deliveryFeeJmd)}</dd>
                </div>
                <div className="flex justify-between text-lg font-black">
                  <dt>Total (cash on delivery)</dt>
                  <dd>{formatJmd(o.totalJmd)}</dd>
                </div>
              </dl>
            </section>
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">Status history</h2>
              <ol className="space-y-1 text-sm">
                {o.history.map((h, i) => (
                  <li key={i}>
                    <b>{ORDER_LABEL[h.newStatus]}</b> · {formatJamaica(h.changedAt)}
                    {h.note && <span className="text-neutral-600"> — {h.note}</span>}
                  </li>
                ))}
              </ol>
            </section>
            <ErrorAlert error={cancel.error} />
            {o.canCancel && (
              <ConfirmButton confirmText="Cancel this order?" onConfirm={() => cancel.mutate()} disabled={cancel.isPending}>
                Cancel order
              </ConfirmButton>
            )}
          </>
        )}
      </Async>
    </div>
  );
}
