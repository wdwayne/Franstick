import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import type { CustomRequestDto, Paginated } from '@sticker/shared';
import { REQUEST_STATUSES, formatJamaica, formatJmd } from '@sticker/shared';
import { Alert, Async, Badge, ConfirmButton, ErrorAlert, Pagination, Select, TextField, fieldErrors } from '../../components/ui';
import { api, qs } from '../../lib/api';
import { REQUEST_LABEL } from '../../lib/status';

export function AdminRequests() {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin', 'requests', status, page],
    queryFn: () => api.get<Paginated<CustomRequestDto>>(`/admin/custom-requests${qs({ status, page })}`),
  });
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-black">Custom requests</h1>
      <Select
        label="Status"
        value={status}
        onChange={(e) => {
          setStatus(e.target.value);
          setPage(1);
        }}
      >
        <option value="">All</option>
        {REQUEST_STATUSES.map((s) => (
          <option key={s} value={s}>
            {REQUEST_LABEL[s]}
          </option>
        ))}
      </Select>
      <Async q={q}>
        <ul className="space-y-2">
          {q.data?.items.map((r) => (
            <li key={r.id}>
              <Link to={`/admin/requests/${r.id}`} className="sticker flex items-center justify-between gap-3 p-3 hover:bg-accent/20">
                <span className="min-w-0">
                  <b className="block truncate">{r.description}</b>
                  <span className="text-xs text-neutral-600">
                    {r.customer?.name} · {formatJamaica(r.submittedAt)}
                  </span>
                </span>
                <Badge status={r.status} label={REQUEST_LABEL[r.status]} />
              </Link>
            </li>
          ))}
          {q.data?.items.length === 0 && <li className="sticker p-6 text-center">No requests.</li>}
        </ul>
        <Pagination page={page} totalPages={q.data?.totalPages ?? 1} onChange={setPage} />
      </Async>
    </div>
  );
}

export function AdminRequestDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const q = useQuery({
    queryKey: ['admin', 'request', id],
    queryFn: async () => (await api.get<{ request: CustomRequestDto }>(`/custom-requests/${id}`)).request,
  });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['admin'] });
  };
  const act = useMutation({ mutationFn: (action: string) => api.patch(`/admin/custom-requests/${id}`, { action }), onSuccess: done });
  const issue = useMutation({
    mutationFn: () => api.post(`/admin/custom-requests/${id}/quotes`, { amountJmd: Number(amount) }),
    onSuccess: () => {
      setAmount('');
      done();
    },
  });
  const withdraw = useMutation({ mutationFn: (qid: string) => api.post(`/admin/quotes/${qid}/withdraw`), onSuccess: done });
  const r = q.data;
  const fe = fieldErrors(issue.error);
  const canQuote = r && ['UNDER_REVIEW', 'QUOTE_DECLINED', 'QUOTE_EXPIRED'].includes(r.status) && !r.activeQuote;
  return (
    <div className="space-y-4">
      <Async q={q}>
        {r && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-3xl font-black">Request</h1>
              <Badge status={r.status} label={REQUEST_LABEL[r.status]} />
            </div>
            <section className="sticker p-4">
              <p className="text-sm text-neutral-600">
                {r.customer?.name} · {r.customer?.phone} · {r.customer?.email}
              </p>
              <p className="mt-2 whitespace-pre-line">{r.description}</p>
              {r.images.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {r.images.map((im, i) => (
                    <li key={im.id}>
                      <a href={im.url} target="_blank" rel="noreferrer">
                        <img src={im.url} alt={`Customer reference ${i + 1}`} className="size-28 rounded-lg border-2 border-ink object-cover" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="sticker space-y-3 p-4">
              <h2 className="font-black">Actions</h2>
              <div className="flex flex-wrap gap-2">
                {r.status === 'SUBMITTED' && (
                  <button className="btn-primary" onClick={() => act.mutate('start_review')}>
                    Accept for quoting
                  </button>
                )}
                {(r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW') && (
                  <ConfirmButton confirmText="Reject this request?" onConfirm={() => act.mutate('reject')}>
                    Reject
                  </ConfirmButton>
                )}
                {(r.status === 'QUOTE_DECLINED' || r.status === 'QUOTE_EXPIRED') && (
                  <button className="btn-accent" onClick={() => act.mutate('reopen')}>
                    Reopen for a new quote
                  </button>
                )}
              </div>
              <ErrorAlert error={act.error ?? withdraw.error} />
              {canQuote && (
                <form
                  className="flex flex-wrap items-end gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    issue.mutate();
                  }}
                >
                  <div className="w-48">
                    <TextField
                      label="Fixed price (JMD)"
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      error={fe.amountJmd}
                    />
                  </div>
                  <button className="btn-primary" disabled={issue.isPending || !amount}>
                    Issue quote
                  </button>
                  <p className="basis-full text-xs text-neutral-600">
                    Valid for 7 days. Quotes can’t be edited — to correct one, withdraw it and issue a new one.
                  </p>
                </form>
              )}
              {issue.error && !fe.amountJmd && <ErrorAlert error={issue.error} />}
              {r.status === 'QUOTE_ACCEPTED' && (
                <Alert kind="info">
                  The customer accepted. It can’t be replaced until their checkout window ends
                  {r.activeQuote?.acceptedCheckoutExpiresAt && <> ({formatJamaica(r.activeQuote.acceptedCheckoutExpiresAt)})</>}.
                </Alert>
              )}
            </section>
            {r.quotes.length > 0 && (
              <section className="sticker p-4">
                <h2 className="mb-2 font-black">Quote history</h2>
                <ul className="divide-y text-sm">
                  {r.quotes.map((qt) => (
                    <li key={qt.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span>
                        <b>{formatJmd(qt.amountJmd)}</b> · issued {formatJamaica(qt.issuedAt)} · expires {formatJamaica(qt.expiresAt)}
                      </span>
                      <span className="flex items-center gap-2">
                        <Badge status={qt.status} />
                        {qt.status === 'ISSUED' && (
                          <ConfirmButton confirmText="Withdraw?" onConfirm={() => withdraw.mutate(qt.id)}>
                            Withdraw
                          </ConfirmButton>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </Async>
    </div>
  );
}
