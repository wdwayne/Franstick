import { useId, useState } from 'react';
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { ApiError, errMessage } from '../lib/api';
import { tone } from '../lib/status';

export function Alert({ kind = 'error', children }: { kind?: 'error' | 'info' | 'success' | 'warn'; children: ReactNode }) {
  const styles = { error: 'bg-red-50 border-berry', info: 'bg-sky-50 border-sky-700', success: 'bg-brand-light border-brand', warn: 'bg-accent/30 border-ink' }[
    kind
  ];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-xl border-2 px-4 py-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}
export const ErrorAlert = ({ error }: { error: unknown }) => (error ? <Alert>{errMessage(error)}</Alert> : null);

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <div role="status" className="flex items-center justify-center gap-3 p-10 text-neutral-600">
    <span className="size-5 animate-spin rounded-full border-4 border-ink border-t-transparent" aria-hidden />
    {label}…
  </div>
);

/** Standard loading / error / empty handling so every page behaves the same. */
export function Async({ q, children, empty }: { q: { isLoading: boolean; error: unknown; refetch?: () => unknown }; children: ReactNode; empty?: ReactNode }) {
  if (q.isLoading) return <Spinner />;
  if (q.error)
    return (
      <div className="space-y-3">
        <ErrorAlert error={q.error} />
        {q.refetch && (
          <button className="btn-ghost" onClick={() => q.refetch?.()}>
            Try again
          </button>
        )}
      </div>
    );
  return <>{empty ?? children}</>;
}

export function Badge({ status, label }: { status: string; label?: string }) {
  return <span className={`inline-block rounded-full border-2 border-ink px-2.5 py-0.5 text-xs font-bold ${tone(status)}`}>{label ?? status}</span>;
}

type FieldProps = { label: string; error?: string; hint?: string };
export function TextField({ label, error, hint, ...p }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} className="input" aria-invalid={!!error} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} {...p} />
      {hint && !error && (
        <p id={`${id}-h`} className="mt-1 text-xs text-neutral-600">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-e`} className="mt-1 text-sm font-semibold text-berry">
          {error}
        </p>
      )}
    </div>
  );
}
export function PasswordField(p: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <TextField {...p} type={show ? 'text' : 'password'} />
      <label className="mt-1 flex items-center gap-2 text-xs">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password
      </label>
    </div>
  );
}
export function TextArea({ label, error, ...p }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea id={id} className="input min-h-28" aria-invalid={!!error} {...p} />
      {error && <p className="mt-1 text-sm font-semibold text-berry">{error}</p>}
    </div>
  );
}
export function Select({ label, error, children, ...p }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} className="input" aria-invalid={!!error} {...p}>
        {children}
      </select>
      {error && <p className="mt-1 text-sm font-semibold text-berry">{error}</p>}
    </div>
  );
}

/** Destructive actions ask for an explicit second click (inline, keyboard-friendly, no modal focus-trap needed). */
export function ConfirmButton({
  children,
  confirmText = 'Are you sure?',
  onConfirm,
  className = 'btn-danger',
  disabled,
}: {
  children: ReactNode;
  confirmText?: string;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking)
    return (
      <button type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>
        {children}
      </button>
    );
  return (
    <span role="group" aria-label="Confirm" className="inline-flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold">{confirmText}</span>
      <button
        type="button"
        className="btn-danger"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        Yes
      </button>
      <button type="button" className="btn-ghost" onClick={() => setAsking(false)}>
        No
      </button>
    </span>
  );
}

export function Pagination({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-center gap-3 py-4">
      <button className="btn-ghost" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Previous
      </button>
      <span className="text-sm font-semibold">
        Page {page} of {totalPages}
      </span>
      <button className="btn-ghost" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        Next
      </button>
    </nav>
  );
}

export function StickerImage({ src, alt, className = '' }: { src?: string | null; alt: string; className?: string }) {
  if (!src) {
    return (
      <div role="img" aria-label={`${alt} (no photo yet)`} className={`flex items-center justify-center bg-brand-light ${className}`}>
        <svg viewBox="0 0 100 100" className="size-1/2 opacity-60" aria-hidden>
          <circle cx="50" cy="50" r="40" fill="#FFC62E" stroke="#1B1B3A" strokeWidth="6" />
          <path d="M32 52q18 22 36 0" fill="none" stroke="#1B1B3A" strokeWidth="6" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" className={`object-cover ${className}`} />;
}

export function PageTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-3xl font-black tracking-tight">{children}</h1>
      {sub && <p className="mt-1 text-neutral-600">{sub}</p>}
    </div>
  );
}
export const fieldErrors = (e: unknown): Record<string, string> => (e instanceof ApiError ? e.fields : {});
