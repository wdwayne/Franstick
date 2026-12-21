import { Router } from 'express';
import { emailOnlySchema, loginSchema, registerSchema, resetPasswordSchema, tokenSchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Limiters } from '../../middleware/rateLimit';
import { requireAuth } from '../../middleware/auth';
import { forgotPassword, authenticate, register, resendVerification, resetPassword, toUserDto, verifyEmail } from './auth.service';
import { endSession, startSession } from './session';

export function authRoutes(ctx: AppContext, limits: Limiters) {
  const r = Router();

  r.post('/register', limits.register, async (req, res) => {
    const body = registerSchema.parse(req.body);
    res.status(201).json({ success: true, data: await register(ctx, body) });
  });
  r.post('/verify-email', limits.verify, async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    res.json({ success: true, data: await verifyEmail(ctx, token) }); // never creates a session (AT-02)
  });
  r.post('/resend-verification', limits.resend, async (req, res) => {
    const { email } = emailOnlySchema.parse(req.body);
    res.json({ success: true, data: await resendVerification(ctx, email) });
  });
  r.post('/login', limits.login, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await authenticate(ctx, email, password);
    await startSession(req, user.id);
    res.json({ success: true, data: { user: await toUserDto(ctx, user) } });
  });
  r.post('/logout', requireAuth, async (req, res) => {
    await endSession(req, res);
    res.json({ success: true, data: { loggedOut: true } });
  });
  r.get('/me', requireAuth, async (req, res) => {
    res.json({ success: true, data: { user: await toUserDto(ctx, req.user!) } });
  });
  r.post('/forgot-password', limits.forgot, async (req, res) => {
    const { email } = emailOnlySchema.parse(req.body);
    res.json({ success: true, data: await forgotPassword(ctx, email) });
  });
  r.post('/reset-password', limits.reset, async (req, res) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await resetPassword(ctx, token, password);
    res.json({ success: true, data: { message: 'Password updated. You can now sign in.' } });
  });
  return r;
}
