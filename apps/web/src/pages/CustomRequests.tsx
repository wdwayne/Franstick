import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { CustomRequestDto, Paginated, QuoteDto } from '@sticker/shared';
import { formatJamaica, formatJmd, LIMITS } from '@sticker/shared';
import { Alert, Async, Badge, ErrorAlert, Pagination, TextArea, fieldErrors } from '../components/ui';
import { api } from '../lib/api';
import { useCart } from '../lib/cart';
import { REQUEST_LABEL } from '../lib/status';

export function RequestList() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['requests', page], queryFn: () => api.get<Paginated<CustomRequestDto>>(`/custom-requests?page=${page}`) });
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-3xl font-black">Custom stickers</h1>
        <Link to="/custom-requests/new" className="btn-primary">
          New request
        </Link>
      </div>
      <p className="mb-4 text-neutral-600">
        Describe the sticker you want and upload up to three reference images. We’ll review it and reply with a fixed price you can accept or decline.
      </p>
      <Async q={q}>
        {q.data?.items.length === 0 ? (
          <div className="sticker p-8 text-center">You haven’t requested anything yet.</div>
        ) : (
          <ul className="space-y-3">
            {q.data?.items.map((r) => (
              <li key={r.id}>
                <Link to={`/custom-requests/${r.id}`} className="sticker flex items-center justify-between gap-3 p-4 hover:bg-accent/20">
                  <div className="min-w-0">
                    <p className="truncate font-bold">{r.description}</p>
                    <p className="text-sm text-neutral-600">{formatJamaica(r.submittedAt)}</p>
                  </div>
                  <Badge status={r.status} label={REQUEST_LABEL[r.status]} />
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

export function NewRequest() {
  const nav = useNavigate();
  const [description, setDescription] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileErr, setFileErr] = useState('');
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.set('description', description);
      files.forEach((f) => fd.append('images', f));
      return api.upload<{ request: CustomRequestDto }>('/custom-requests', fd);
    },
    onSuccess: ({ request }) => nav(`/custom-requests/${request.id}`),
  });
  const fe = fieldErrors(m.error);
  // Client-side checks are only a convenience; the server re-validates type, size and actual image content.
  const pick = (list: FileList | null) => {
    const picked = Array.from(list ?? []);
    const max = LIMITS.requestImages;
    if (picked.length > max.maxCount) return setFileErr(`Choose at most ${max.maxCount} images.`);
    const bad = picked.find((f) => !['image/png', 'image/jpeg'].includes(f.type) || f.size > max.maxBytes);
    if (bad) return setFileErr(`"${bad.name}" must be a PNG or JPG under 10 MB.`);
    setFileErr('');
    setFiles(picked);
  };
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-6 text-3xl font-black">Request a custom sticker</h1>
      <form
        className="sticker space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <TextArea
          label="Describe your sticker"
          required
          minLength={10}
          maxLength={LIMITS.descriptionMax}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={fe.description}
          placeholder="Size, colours, text, where it will be used…"
        />
        <div>
          <label htmlFor="imgs" className="label">
            Reference images (optional, up to 3 PNG/JPG, 10 MB each)
          </label>
          <input id="imgs" type="file" accept="image/png,image/jpeg" multiple className="input" onChange={(e) => pick(e.target.files)} />
          {files.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm">
              {files.map((f) => (
                <li key={f.name}>{f.name}</li>
              ))}
            </ul>
          )}
          {(fileErr || fe.images) && <p className="mt-1 text-sm font-semibold text-berry">{fileErr || fe.images}</p>}
          <p className="mt-1 text-xs text-neutral-600">Your images are private: only you and our team can see them.</p>
        </div>
        {m.error && !Object.keys(fe).length && <ErrorAlert error={m.error} />}
        <button className="btn-primary w-full" disabled={m.isPending || !!fileErr}>
          {m.isPending ? 'Uploading…' : 'Submit request'}
        </button>
      </form>
    </div>
  );
}

function QuoteCard({ quote, requestId }: { quote: QuoteDto; requestId: string }) {
  const qc = useQueryClient();
  const { addQuote } = useCart();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['request', requestId] });
    void qc.invalidateQueries({ queryKey: ['requests'] });
  };
  const accept = useMutation({ mutationFn: () => api.post(`/quotes/${quote.id}/accept`), onSuccess: refresh, onError: refresh });
  const decline = useMutation({ mutationFn: () => api.post(`/quotes/${quote.id}/decline`), onSuccess: refresh, onError: refresh });
  const toCart = useMutation({ mutationFn: () => addQuote.mutateAsync(quote.id), onSuccess: refresh });
  const err = accept.error ?? decline.error ?? toCart.error;
  return (
    <li className="sticker p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-2xl font-black">{formatJmd(quote.amountJmd)}</p>
        <Badge status={quote.status} />
      </div>
      {quote.status === 'ISSUED' && (
        <p className="mt-1 text-sm">
          Fixed price for this request. Accept by <b>{formatJamaica(quote.expiresAt)}</b> (Jamaica time).
        </p>
      )}
      {quote.status === 'ACCEPTED' && (
        <p className="mt-1 text-sm">
          Accepted. Add it to your cart and check out by <b>{formatJamaica(quote.acceptedCheckoutExpiresAt!)}</b>.
        </p>
      )}
      {quote.status === 'EXPIRED' && <p className="mt-1 text-sm">This quote has expired. Contact us if you’d still like this sticker and we’ll re-quote.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {quote.status === 'ISSUED' && (
          <>
            <button className="btn-primary" disabled={accept.isPending} onClick={() => accept.mutate()}>
              Accept quote
            </button>
            <button className="btn-ghost" disabled={decline.isPending} onClick={() => decline.mutate()}>
              Decline
            </button>
          </>
        )}
        {quote.status === 'ACCEPTED' &&
          (quote.inCart ? (
            <Link to="/cart" className="btn-accent">
              In your cart · View cart
            </Link>
          ) : (
            <button className="btn-accent" disabled={toCart.isPending} onClick={() => toCart.mutate()}>
              Add to cart
            </button>
          ))}
      </div>
      <div className="mt-2">
        <ErrorAlert error={err} />
      </div>
    </li>
  );
}

export function RequestDetail() {
  const { id } = useParams();
  const q = useQuery({
    queryKey: ['request', id],
    queryFn: async () => (await api.get<{ request: CustomRequestDto }>(`/custom-requests/${id}`)).request,
    retry: false,
  });
  const r = q.data;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Async q={q}>
        {r && (
          <>
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-3xl font-black">Custom request</h1>
              <Badge status={r.status} label={REQUEST_LABEL[r.status]} />
            </div>
            <section className="sticker p-4">
              <p className="whitespace-pre-line">{r.description}</p>
              <p className="mt-2 text-xs text-neutral-600">Submitted {formatJamaica(r.submittedAt)}</p>
              {r.images.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {r.images.map((im, i) => (
                    <li key={im.id}>
                      <a href={im.url} target="_blank" rel="noreferrer">
                        <img src={im.url} alt={`Reference image ${i + 1}`} className="size-24 rounded-lg border-2 border-ink object-cover" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {r.status === 'SUBMITTED' && <Alert kind="info">We’ve received your request and will review it soon.</Alert>}
            {r.status === 'UNDER_REVIEW' && <Alert kind="info">We’re preparing your quote. You’ll get an email when it’s ready.</Alert>}
            {r.status === 'REJECTED' && <Alert kind="warn">Sorry, we’re unable to make this sticker.</Alert>}
            {r.status === 'ORDERED' && (
              <Alert kind="success">
                Ordered!{' '}
                <Link className="font-bold underline" to="/orders">
                  See your orders
                </Link>
              </Alert>
            )}
            {r.quotes.length > 0 && (
              <section>
                <h2 className="mb-2 text-lg font-black">Quotes</h2>
                <ul className="space-y-3">
                  {r.quotes.map((qt) => (
                    <QuoteCard key={qt.id} quote={qt} requestId={r.id} />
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
