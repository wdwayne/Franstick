import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert, ErrorAlert, PasswordField, Spinner, TextField, fieldErrors } from '../components/ui';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../lib/auth';

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="sticker mx-auto max-w-md p-6">
    <h1 className="mb-4 text-2xl font-black">{title}</h1>
    {children}
  </div>
);
/** Only same-site relative paths are allowed as post-login destinations (open-redirect guard). */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : null);

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resent, setResent] = useState(false);
  const m = useMutation({
    mutationFn: () => login(email, password),
    onSuccess: (u) => nav(safeNext(sp.get('next')) ?? (u.role === 'ADMIN' ? '/admin' : '/'), { replace: true }),
  });
  const resend = useMutation({ mutationFn: () => api.post('/auth/resend-verification', { email }), onSuccess: () => setResent(true) });
  const unverified = m.error instanceof ApiError && m.error.code === 'EMAIL_NOT_VERIFIED';
  return (
    <Card title="Sign in">
      <form
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          setResent(false);
          m.mutate();
        }}
      >
        <TextField label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordField label="Password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <ErrorAlert error={m.error} />
        {unverified && !resent && (
          <button type="button" className="btn-accent w-full" disabled={resend.isPending} onClick={() => resend.mutate()}>
            Resend verification email
          </button>
        )}
        {resent && <Alert kind="success">If that account needs verifying, a new link is on its way.</Alert>}
        <button className="btn-primary w-full" disabled={m.isPending}>
          {m.isPending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="mt-4 flex justify-between text-sm">
        <Link className="font-bold underline" to="/forgot-password">
          Forgot password?
        </Link>
        <Link className="font-bold underline" to="/register">
          Create account
        </Link>
      </p>
    </Card>
  );
}

export function Register() {
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '' });
  const m = useMutation({ mutationFn: () => api.post<{ message: string }>('/auth/register', f) });
  const fe = fieldErrors(m.error);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  if (m.isSuccess)
    return (
      <Card title="Check your email">
        <Alert kind="success">{m.data.message}</Alert>
        <p className="mt-4 text-sm">
          The link expires in 24 hours. Once verified you can{' '}
          <Link to="/login" className="font-bold underline">
            sign in
          </Link>
          .
        </p>
      </Card>
    );
  return (
    <Card title="Create your account">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <TextField label="Full name" autoComplete="name" required value={f.name} onChange={set('name')} error={fe.name} />
        <TextField label="Email" type="email" autoComplete="email" required value={f.email} onChange={set('email')} error={fe.email} />
        <TextField
          label="Phone (for delivery)"
          type="tel"
          autoComplete="tel"
          required
          value={f.phone}
          onChange={set('phone')}
          error={fe.phone}
          hint="e.g. 876 555 0123"
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          required
          minLength={8}
          value={f.password}
          onChange={set('password')}
          error={fe.password}
          hint="At least 8 characters. A short phrase works well."
        />
        {m.error && !Object.keys(fe).length && <ErrorAlert error={m.error} />}
        <button className="btn-primary w-full" disabled={m.isPending}>
          {m.isPending ? 'Creating…' : 'Create account'}
        </button>
      </form>
      <p className="mt-4 text-sm">
        Already have an account?{' '}
        <Link className="font-bold underline" to="/login">
          Sign in
        </Link>
      </p>
    </Card>
  );
}

export function VerifyEmail() {
  const [sp] = useSearchParams();
  const token = sp.get('token');
  const { refresh } = useAuth();
  const fired = useRef(false);
  const m = useMutation({
    mutationFn: () => api.post<{ status: 'VERIFIED' | 'ALREADY_VERIFIED' }>('/auth/verify-email', { token }),
    onSuccess: () => void refresh(),
  });
  useEffect(() => {
    if (token && !fired.current) {
      fired.current = true;
      m.mutate();
    }
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!token)
    return (
      <Card title="Verify email">
        <Alert>This link is missing its token. Open the link from your email again.</Alert>
      </Card>
    );
  return (
    <Card title="Email verification">
      {m.isPending || m.isIdle ? (
        <Spinner label="Verifying" />
      ) : m.isSuccess ? (
        <>
          <Alert kind="success">{m.data.status === 'ALREADY_VERIFIED' ? 'Your email was already verified.' : 'Email verified! Your account is ready.'}</Alert>
          <Link to="/login" className="btn-primary mt-4 w-full">
            Sign in
          </Link>
        </>
      ) : (
        <>
          <ErrorAlert error={m.error} />
          <p className="mt-4 text-sm">
            You can request a fresh link from the{' '}
            <Link to="/login" className="font-bold underline">
              sign-in page
            </Link>{' '}
            (try signing in and choose “Resend”).
          </p>
        </>
      )}
    </Card>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const m = useMutation({ mutationFn: () => api.post<{ message: string }>('/auth/forgot-password', { email }) });
  return (
    <Card title="Forgot your password?">
      {m.isSuccess ? (
        <Alert kind="success">{m.data.message}</Alert>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <TextField label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <ErrorAlert error={m.error} />
          <button className="btn-primary w-full" disabled={m.isPending}>
            Send reset link
          </button>
        </form>
      )}
    </Card>
  );
}

export function ResetPassword() {
  const [sp] = useSearchParams();
  const [password, setPassword] = useState('');
  const m = useMutation({ mutationFn: () => api.post<{ message: string }>('/auth/reset-password', { token: sp.get('token'), password }) });
  const fe = fieldErrors(m.error);
  return (
    <Card title="Choose a new password">
      {m.isSuccess ? (
        <>
          <Alert kind="success">{m.data.message}</Alert>
          <Link to="/login" className="btn-primary mt-4 w-full">
            Sign in
          </Link>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <PasswordField
            label="New password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={fe.password}
          />
          {m.error && !fe.password && <ErrorAlert error={m.error} />}
          <button className="btn-primary w-full" disabled={m.isPending || !sp.get('token')}>
            Update password
          </button>
        </form>
      )}
    </Card>
  );
}

export function AcceptInvite() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const [f, setF] = useState({ name: '', phone: '', password: '' });
  const [info, setInfo] = useState<{ email: string; existingAccount: boolean } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    api.post<{ email: string; existingAccount: boolean }>('/admin/invitations/inspect', { token }).then(setInfo, setErr);
  }, [token]);
  const m = useMutation({ mutationFn: () => api.post<{ message: string }>('/admin/invitations/accept', info?.existingAccount ? { token } : { token, ...f }) });
  const fe = fieldErrors(m.error);
  return (
    <Card title="Administrator invitation">
      {err ? (
        <ErrorAlert error={err} />
      ) : !info ? (
        <Spinner />
      ) : m.isSuccess ? (
        <>
          <Alert kind="success">{m.data.message}</Alert>
          <Link to="/login" className="btn-primary mt-4 w-full">
            Sign in
          </Link>
        </>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate();
          }}
        >
          <p className="text-sm">
            Accepting as <b>{info.email}</b>.
          </p>
          {info.existingAccount ? (
            <p className="text-sm">You already have an account; it will be upgraded to administrator.</p>
          ) : (
            <>
              <TextField label="Full name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={fe.name} />
              <TextField label="Phone" type="tel" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={fe.phone} />
              <PasswordField
                label="Password"
                required
                minLength={8}
                value={f.password}
                onChange={(e) => setF({ ...f, password: e.target.value })}
                error={fe.password}
              />
            </>
          )}
          {m.error && !Object.keys(fe).length && <ErrorAlert error={m.error} />}
          <button className="btn-primary w-full" disabled={m.isPending}>
            Accept invitation
          </button>
        </form>
      )}
    </Card>
  );
}
