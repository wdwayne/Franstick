import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CustomRequestDto, NotificationDto, OrderDto, OrderStatus, Paginated } from '@sticker/shared';
import { ORDER_STATUSES, ORDER_TRANSITIONS, formatJamaica, formatJmd } from '@sticker/shared';
import { Alert, Async, Badge, ConfirmButton, ErrorAlert, Pagination, Select, TextField, fieldErrors } from '../../components/ui';
import { api, qs } from '../../lib/api';
import { ORDER_LABEL, REQUEST_LABEL } from '../../lib/status';

interface Dashboard {
  orders: Record<string, number>;
  openRequests: number;
  awaitingCustomer: number;
  failedNotifications: number;
  lowStock: { id: string; name: string; stockQuantity: number }[];
  recentOrders: OrderDto[];
  recentRequests: CustomRequestDto[];
}
export function AdminDashboard() {
  const q = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api.get<Dashboard>('/admin/dashboard') });
  const d = q.data;
  const Stat = ({ label, value, to, warn }: { label: string; value: number; to: string; warn?: boolean }) => (
    <Link to={to} className={`sticker p-4 hover:bg-accent/20 ${warn && value > 0 ? 'bg-red-50' : ''}`}>
      <p className="text-3xl font-black">{value}</p>
      <p className="text-sm font-bold">{label}</p>
    </Link>
  );
  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-black">Dashboard</h1>
      <Async q={q}>
        {d && (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Processing orders" value={d.orders.PROCESSING ?? 0} to="/admin/orders?status=PROCESSING" />
              <Stat label="Preparing" value={d.orders.PREPARING ?? 0} to="/admin/orders?status=PREPARING" />
              <Stat label="Requests to review" value={d.openRequests} to="/admin/requests" />
              <Stat label="Failed emails" value={d.failedNotifications} to="/admin/notifications" warn />
            </div>
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">Low stock (5 or fewer)</h2>
              {d.lowStock.length === 0 ? (
                <p className="text-sm">All good.</p>
              ) : (
                <ul className="text-sm">
                  {d.lowStock.map((p) => (
                    <li key={p.id}>
                      <Link className="underline" to={`/admin/products/${p.id}`}>
                        {p.name}
                      </Link>{' '}
                      — <b>{p.stockQuantity}</b> left
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">Recent orders</h2>
              <ul className="divide-y text-sm">
                {d.recentOrders.map((o) => (
                  <li key={o.id} className="flex justify-between py-2">
                    <Link className="font-bold underline" to={`/admin/orders/${o.id}`}>
                      {o.reference}
                    </Link>
                    <span>{o.customer?.name}</span>
                    <Badge status={o.status} label={ORDER_LABEL[o.status]} />
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </Async>
    </div>
  );
}

export function AdminOrders() {
  const [f, setF] = useState({ status: '', q: '', page: 1 });
  const q = useQuery({ queryKey: ['admin', 'orders', f], queryFn: () => api.get<Paginated<OrderDto>>(`/admin/orders${qs(f)}`), placeholderData: (p) => p });
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-black">Orders</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}>
          <option value="">All</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ORDER_LABEL[s]}
            </option>
          ))}
        </Select>
        <TextField label="Reference" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} placeholder="STK-…" />
      </div>
      <Async q={q}>
        <div className="sticker overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b-2 border-ink">
              <tr>
                <th className="p-3">Reference</th>
                <th>Customer</th>
                <th>Placed</th>
                <th>Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {q.data?.items.map((o) => (
                <tr key={o.id} className="border-b last:border-0">
                  <td className="p-3">
                    <Link className="font-bold underline" to={`/admin/orders/${o.id}`}>
                      {o.reference}
                    </Link>
                  </td>
                  <td>{o.customer?.name}</td>
                  <td>{formatJamaica(o.createdAt)}</td>
                  <td>{formatJmd(o.totalJmd)}</td>
                  <td>
                    <Badge status={o.status} label={ORDER_LABEL[o.status]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data?.items.length === 0 && <p className="p-6 text-center">No orders match.</p>}
        </div>
        <Pagination page={f.page} totalPages={q.data?.totalPages ?? 1} onChange={(page) => setF({ ...f, page })} />
      </Async>
    </div>
  );
}

export function AdminOrderDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'order', id], queryFn: async () => (await api.get<{ order: OrderDto }>(`/orders/${id}`)).order });
  const move = useMutation({
    mutationFn: (newStatus: OrderStatus) => api.patch<{ order: OrderDto }>(`/admin/orders/${id}/status`, { newStatus }),
    onSuccess: ({ order }) => {
      qc.setQueryData(['admin', 'order', id], order);
      void qc.invalidateQueries({ queryKey: ['admin'] });
    },
  });
  const o = q.data;
  return (
    <div className="space-y-4">
      <Async q={q}>
        {o && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-3xl font-black">{o.reference}</h1>
              <Badge status={o.status} label={ORDER_LABEL[o.status]} />
            </div>
            <section className="sticker p-4 text-sm">
              <h2 className="mb-1 font-black">Customer & delivery</h2>
              <p>
                {o.customer?.name} · {o.customer?.phone} · {o.customer?.email}
              </p>
              <p>
                Deliver to <b>{o.deliveryLocationName}</b> · cash on delivery <b>{formatJmd(o.totalJmd)}</b>
              </p>
            </section>
            <section className="sticker p-4">
              <ul className="divide-y text-sm">
                {o.items.map((i) => (
                  <li key={i.id} className="flex justify-between py-2">
                    <span>
                      {i.quantity} × {i.name} {i.type === 'QUOTE' && <Badge status="QUOTE_ACCEPTED" label="Custom" />}
                    </span>
                    <b>{formatJmd(i.lineTotalJmd)}</b>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-right text-sm">
                Delivery {formatJmd(o.deliveryFeeJmd)} · <b>Total {formatJmd(o.totalJmd)}</b>
              </p>
            </section>
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">Update status</h2>
              {ORDER_TRANSITIONS[o.status].length === 0 ? (
                <p className="text-sm">This order is {(ORDER_LABEL[o.status] ?? o.status).toLowerCase()} — no further changes.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {ORDER_TRANSITIONS[o.status].map((s) =>
                    s === 'CANCELLED' ? (
                      <ConfirmButton key={s} confirmText="Cancel and restore stock?" onConfirm={() => move.mutate(s)}>
                        Cancel order
                      </ConfirmButton>
                    ) : (
                      <button key={s} className="btn-primary" disabled={move.isPending} onClick={() => move.mutate(s)}>
                        Mark {(ORDER_LABEL[s] ?? s).toLowerCase()}
                      </button>
                    ),
                  )}
                </div>
              )}
              <div className="mt-2">
                <ErrorAlert error={move.error} />
              </div>
            </section>
            <section className="sticker p-4">
              <h2 className="mb-2 font-black">History</h2>
              <ol className="space-y-1 text-sm">
                {o.history.map((h, i) => (
                  <li key={i}>
                    <b>{ORDER_LABEL[h.newStatus]}</b> · {formatJamaica(h.changedAt)} · {h.actor ?? 'system'}
                    {h.note && ` — ${h.note}`}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </Async>
    </div>
  );
}

export function AdminNotifications() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin', 'notifications', status, page],
    queryFn: () => api.get<Paginated<NotificationDto>>(`/admin/notifications${qs({ status, page })}`),
  });
  const retry = useMutation({
    mutationFn: (id: string) => api.post(`/admin/notifications/${id}/retry`),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['admin'] }),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-black">Email log</h1>
      <Select
        label="Status"
        value={status}
        onChange={(e) => {
          setStatus(e.target.value);
          setPage(1);
        }}
      >
        <option value="">All</option>
        {['FAILED', 'PENDING', 'SENT', 'SKIPPED'].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </Select>
      <ErrorAlert error={retry.error} />
      <Async q={q}>
        <div className="sticker overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b-2 border-ink">
              <tr>
                <th className="p-3">Template</th>
                <th>To</th>
                <th>Status</th>
                <th>Tries</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {q.data?.items.map((n) => (
                <tr key={n.id} className="border-b align-top last:border-0">
                  <td className="p-3 font-bold">{n.template}</td>
                  <td>{n.recipient}</td>
                  <td>
                    <Badge status={n.status} />
                    {n.lastError && <p className="mt-1 max-w-xs text-xs text-neutral-600">{n.lastError}</p>}
                  </td>
                  <td>{n.attempts}</td>
                  <td>{formatJamaica(n.createdAt)}</td>
                  <td>
                    {n.status === 'FAILED' && (
                      <button className="btn-ghost !py-1" disabled={retry.isPending} onClick={() => retry.mutate(n.id)}>
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data?.items.length === 0 && <p className="p-6 text-center">Nothing here.</p>}
        </div>
        <Pagination page={page} totalPages={q.data?.totalPages ?? 1} onChange={setPage} />
      </Async>
    </div>
  );
}

interface Invitation {
  id: string;
  email: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  status: string;
}
export function AdminInvitations() {
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'invitations'],
    queryFn: async () => (await api.get<{ invitations: Invitation[] }>('/admin/invitations')).invitations,
  });
  const invite = useMutation({
    mutationFn: () => api.post('/admin/invitations', { email }),
    onSuccess: () => {
      setEmail('');
      void qc.invalidateQueries({ queryKey: ['admin', 'invitations'] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/admin/invitations/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'invitations'] }),
  });
  const fe = fieldErrors(invite.error);
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-black">Administrators</h1>
      <form
        className="sticker flex flex-wrap items-end gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          invite.mutate();
        }}
      >
        <div className="min-w-60 flex-1">
          <TextField
            label="Invite by email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fe.email}
            hint="They receive a single-use link valid for 48 hours."
          />
        </div>
        <button className="btn-primary" disabled={invite.isPending}>
          Send invitation
        </button>
      </form>
      {invite.error && !fe.email && <ErrorAlert error={invite.error} />}
      {invite.isSuccess && <Alert kind="success">Invitation sent.</Alert>}
      <Async q={q}>
        <ul className="sticker divide-y">
          {q.data?.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <span>
                <b>{i.email}</b> · invited by {i.createdBy} · expires {formatJamaica(i.expiresAt)}
              </span>
              <span className="flex items-center gap-2">
                <Badge status={i.status} />
                {i.status === 'PENDING' && (
                  <ConfirmButton confirmText="Revoke?" onConfirm={() => revoke.mutate(i.id)}>
                    Revoke
                  </ConfirmButton>
                )}
              </span>
            </li>
          ))}
          {q.data?.length === 0 && <li className="p-4 text-center text-sm">No invitations yet.</li>}
        </ul>
      </Async>
    </div>
  );
}
export { REQUEST_LABEL };
