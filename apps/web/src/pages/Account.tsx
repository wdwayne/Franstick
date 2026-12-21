import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { UserDto } from '@sticker/shared';
import { Alert, ConfirmButton, ErrorAlert, PasswordField, TextField, fieldErrors } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export default function Account() {
  const { user, refresh, logout } = useAuth();
  const nav = useNavigate();
  const [p, setP] = useState({ name: user?.name ?? '', phone: user?.phone ?? '', email: user?.email ?? '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [delPw, setDelPw] = useState('');
  const save = useMutation({
    mutationFn: () => api.patch<{ user: UserDto }>('/users/me', { name: p.name, phone: p.phone, ...(p.email !== user?.email ? { email: p.email } : {}) }),
    onSuccess: () => void refresh(),
  });
  const change = useMutation({
    mutationFn: () => api.patch<{ message: string }>('/users/me/password', pw),
    onSuccess: () => setPw({ currentPassword: '', newPassword: '' }),
  });
  const del = useMutation({
    mutationFn: () => api.del('/users/me', { password: delPw }),
    onSuccess: async () => {
      await logout();
      nav('/');
    },
  });
  const fe = fieldErrors(save.error),
    pe = fieldErrors(change.error);
  if (!user) return null;
  return (
    <div className="mx-auto max-w-xl space-y-8">
      <h1 className="text-3xl font-black">My account</h1>
      <form
        className="sticker space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <h2 className="text-lg font-black">Profile</h2>
        <TextField label="Full name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} error={fe.name} />
        <TextField label="Phone" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} error={fe.phone} />
        <TextField
          label="Email"
          type="email"
          value={p.email}
          onChange={(e) => setP({ ...p, email: e.target.value })}
          error={fe.email}
          hint="Changing your email sends a verification link to the new address; it only takes effect once verified."
        />
        {user.pendingEmail && (
          <Alert kind="info">
            Waiting for you to verify <b>{user.pendingEmail}</b>. Until then you sign in with {user.email}.
          </Alert>
        )}
        {save.error && !Object.keys(fe).length && <ErrorAlert error={save.error} />}
        {save.isSuccess && <Alert kind="success">Saved.</Alert>}
        <button className="btn-primary" disabled={save.isPending}>
          Save changes
        </button>
      </form>

      <form
        className="sticker space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          change.mutate();
        }}
      >
        <h2 className="text-lg font-black">Change password</h2>
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={pw.currentPassword}
          onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
        />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          minLength={8}
          value={pw.newPassword}
          onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
          error={pe.newPassword ?? pe.password}
        />
        {change.error && !Object.keys(pe).length && <ErrorAlert error={change.error} />}
        {change.isSuccess && <Alert kind="success">{change.data.message}</Alert>}
        <button className="btn-primary" disabled={change.isPending}>
          Update password
        </button>
      </form>

      <section className="sticker space-y-3 border-berry p-5">
        <h2 className="text-lg font-black text-berry">Delete account</h2>
        <p className="text-sm">
          Your personal details are removed and you are signed out everywhere. Past orders are kept for our records without your details.
        </p>
        <PasswordField label="Confirm with your password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />
        <ErrorAlert error={del.error} />
        <ConfirmButton confirmText="This cannot be undone." disabled={!delPw} onConfirm={() => del.mutate()}>
          Delete my account
        </ConfirmButton>
      </section>
    </div>
  );
}
