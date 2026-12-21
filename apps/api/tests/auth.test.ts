import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { PASSWORD, agent, buildHarness, createUser, login, resetDb } from './helpers';
import type { Harness } from './helpers';
import { hashToken } from '../src/utils/tokens';

let h: Harness;
beforeAll(() => {
  h = buildHarness();
});
afterAll(() => h.close());
beforeEach(() => resetDb(h));

const register = (api: ReturnType<typeof agent>, email = 'ann@example.com', password = PASSWORD) =>
  api.post('/auth/register').send({ name: 'Ann Brown', email, phone: '876 555 0101', password });

describe('registration & verification', () => {
  it('creates an UNVERIFIED account and emails a single-use link (AUTH-03)', async () => {
    const api = agent(h);
    const res = await register(api, 'Ann@Example.com'); // mixed case is normalised (AUTH-02)
    expect(res.status).toBe(201);
    await h.ctx.mail.drain();
    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'ann@example.com' } });
    expect(user.isVerified).toBe(false);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/); // AUTH-09
    expect(h.mail.tokenFrom('ann@example.com')).toBeTruthy();
  });

  it('AT-01: unverified customer cannot log in and is told how to proceed', async () => {
    const api = agent(h);
    await register(api);
    const res = await api.post('/auth/login').send({ email: 'ann@example.com', password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(res.headers['set-cookie']).toBeUndefined(); // no session
  });

  it('verifies once; AT-02: re-clicking says already verified and creates NO session', async () => {
    const api = agent(h);
    await register(api);
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom('ann@example.com')!;
    const first = await api.post('/auth/verify-email').send({ token });
    expect(first.body.data.status).toBe('VERIFIED');
    const again = await api.post('/auth/verify-email').send({ token });
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe('ALREADY_VERIFIED');
    expect(again.headers['set-cookie']).toBeUndefined();
    expect((await api.get('/auth/me')).status).toBe(401);
    expect((await api.post('/auth/login').send({ email: 'ann@example.com', password: PASSWORD })).status).toBe(200);
  });

  it('AUTH-05: tokens expire after 24 hours', async () => {
    const api = agent(h);
    await register(api);
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom('ann@example.com')!;
    h.clock.advance(24 * 3_600_000 + 1000);
    const res = await api.post('/auth/verify-email').send({ token });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('AUTH-07: a resent link replaces (invalidates) the earlier one', async () => {
    const api = agent(h);
    await register(api);
    await h.ctx.mail.drain();
    const oldToken = h.mail.tokenFrom('ann@example.com')!;
    await api.post('/auth/resend-verification').send({ email: 'ann@example.com' });
    await h.ctx.mail.drain();
    const newToken = h.mail.tokenFrom('ann@example.com')!;
    expect(newToken).not.toBe(oldToken);
    expect((await api.post('/auth/verify-email').send({ token: oldToken })).body.error.code).toBe('TOKEN_INVALID');
    expect((await api.post('/auth/verify-email').send({ token: newToken })).body.data.status).toBe('VERIFIED');
  });

  it('never stores raw tokens: only SHA-256 hashes exist in the database', async () => {
    const api = agent(h);
    await register(api);
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom('ann@example.com')!;
    const row = await h.ctx.prisma.emailVerificationToken.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(await h.ctx.prisma.emailNotification.findMany())).not.toContain(token);
  });

  it('registering an existing email gives the same generic response (no enumeration)', async () => {
    await createUser(h, { email: 'taken@example.com' });
    const api = agent(h);
    const a = await register(api, 'taken@example.com');
    const b = await register(api, 'brand-new@example.com');
    expect(a.status).toBe(201);
    expect(a.body).toEqual(b.body);
  });

  it('rejects short, overlong and common passwords (AUTH-08)', async () => {
    const api = agent(h);
    expect((await register(api, 'a@example.com', 'short')).status).toBe(422);
    expect((await register(api, 'b@example.com', 'x'.repeat(129))).status).toBe(422);
    const common = await register(api, 'c@example.com', 'password123');
    expect(common.status).toBe(422);
    expect(common.body.error.message).toMatch(/too common/i);
  });
});

describe('login, sessions & CSRF', () => {
  it('sets an HttpOnly session cookie and logout invalidates it (AUTH-13)', async () => {
    const user = await createUser(h);
    const api = agent(h);
    const res = await api.post('/auth/login').send({ email: user.email, password: PASSWORD });
    expect(res.status).toBe(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
    expect((await api.get('/auth/me')).body.data.user.email).toBe(user.email);
    expect((await api.post('/auth/logout').send()).status).toBe(200);
    expect((await api.get('/auth/me')).status).toBe(401);
  });

  it('gives identical errors for wrong password and unknown email', async () => {
    const user = await createUser(h);
    const api = agent(h);
    const a = await api.post('/auth/login').send({ email: user.email, password: 'wrong-password-1' });
    const b = await api.post('/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password-1' });
    expect(a.status).toBe(401);
    expect(b.body).toEqual(a.body);
  });

  it('rotates the session id on login (fixation defence)', async () => {
    const user = await createUser(h);
    const api = agent(h);
    const sid = (r: request.Response) => /sid=([^;]+)/.exec(String(r.headers['set-cookie']))?.[1];
    const first = sid(await api.post('/auth/login').send({ email: user.email, password: PASSWORD }));
    const second = sid(await api.post('/auth/login').send({ email: user.email, password: PASSWORD }));
    expect(first).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it('blocks state-changing requests without the CSRF header or from a foreign origin', async () => {
    const user = await createUser(h);
    const noHeader = await request(h.app).post('/api/v1/auth/login').send({ email: user.email, password: PASSWORD });
    expect(noHeader.status).toBe(403);
    const evil = await request(h.app)
      .post('/api/v1/auth/login')
      .set('X-Requested-With', 'sticker-web')
      .set('Origin', 'https://evil.example')
      .send({ email: user.email, password: PASSWORD });
    expect(evil.status).toBe(403);
  });

  it('rate limits repeated login attempts (TD §6)', async () => {
    const limited = buildHarness({ rateLimits: true });
    try {
      const api = agent(limited);
      let last = 0;
      for (let i = 0; i < 12; i++) last = (await api.post('/auth/login').send({ email: 'x@example.com', password: 'whatever-1' })).status;
      expect(last).toBe(429);
    } finally {
      await limited.close();
    }
  });
});

describe('password reset & change', () => {
  it('AT-03: unknown email gets the SAME generic success and no email is sent', async () => {
    const user = await createUser(h);
    const api = agent(h);
    const known = await api.post('/auth/forgot-password').send({ email: user.email });
    const unknown = await api.post('/auth/forgot-password').send({ email: 'ghost@example.com' });
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual(known.body);
    await h.ctx.mail.drain();
    expect(h.mail.sent.map((m) => m.to)).toEqual([user.email]);
  });

  it('reset token is single use, works once, and signs out every session (AUTH-10/14)', async () => {
    const user = await createUser(h);
    const session = await login(h, user.email);
    await agent(h).post('/auth/forgot-password').send({ email: user.email });
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom(user.email)!;
    const newPw = 'a brand new passphrase 42';
    expect((await agent(h).post('/auth/reset-password').send({ token, password: newPw })).status).toBe(200);
    expect((await agent(h).post('/auth/reset-password').send({ token, password: 'another passphrase 43' })).status).toBe(422); // reuse
    expect((await session.get('/auth/me')).status).toBe(401); // old session dead
    expect((await agent(h).post('/auth/login').send({ email: user.email, password: newPw })).status).toBe(200);
  });

  it('reset token expires after one hour', async () => {
    const user = await createUser(h);
    await agent(h).post('/auth/forgot-password').send({ email: user.email });
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom(user.email)!;
    h.clock.advance(61 * 60_000);
    const res = await agent(h).post('/auth/reset-password').send({ token, password: 'a brand new passphrase 42' });
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('password change needs the current password and invalidates OTHER sessions', async () => {
    const user = await createUser(h);
    const a = await login(h, user.email);
    const b = await login(h, user.email);
    const bad = await a.patch('/users/me/password').send({ currentPassword: 'nope-nope-nope', newPassword: 'a brand new passphrase 42' });
    expect(bad.status).toBe(403);
    expect((await a.patch('/users/me/password').send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase 42' })).status).toBe(200);
    expect((await b.get('/auth/me')).status).toBe(401);
    expect((await a.get('/auth/me')).status).toBe(200); // this browser stays signed in on a fresh session
  });
});

describe('profile & account deletion', () => {
  it('email change takes effect only after the NEW address is verified (AUTH-11)', async () => {
    const user = await createUser(h);
    const api = await login(h, user.email);
    const res = await api.patch('/users/me').send({ email: 'Fresh@Example.com' });
    expect(res.body.data.user.email).toBe(user.email);
    expect(res.body.data.user.pendingEmail).toBe('fresh@example.com');
    await h.ctx.mail.drain();
    const token = h.mail.tokenFrom('fresh@example.com')!;
    expect((await agent(h).post('/auth/verify-email').send({ token })).body.data.status).toBe('VERIFIED');
    expect((await api.get('/auth/me')).body.data.user.email).toBe('fresh@example.com');
  });

  it('AUTH-12: deletion anonymises the user, ends sessions, and keeps historical orders', async () => {
    const user = await createUser(h);
    const api = await login(h, user.email);
    const loc = await h.ctx.prisma.deliveryLocation.findFirstOrThrow();
    await h.ctx.prisma.order.create({
      data: {
        reference: 'STK-TEST-AAAAAA',
        userId: user.id,
        deliveryLocationId: loc.id,
        deliveryLocationName: loc.name,
        subtotalJmd: 0,
        deliveryFeeJmd: 0,
        totalJmd: 0,
        status: 'DELIVERED',
        idempotencyKey: 'k',
        requestHash: 'h',
      },
    });
    const res = await api.del('/users/me').send({ password: PASSWORD });
    expect(res.status).toBe(200);
    const after = await h.ctx.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.isActive).toBe(false);
    expect(after.email).not.toBe(user.email);
    expect(after.phone).toBe('');
    expect(await h.ctx.prisma.order.count({ where: { userId: user.id } })).toBe(1);
    expect((await api.get('/auth/me')).status).toBe(401);
    expect((await agent(h).post('/auth/login').send({ email: user.email, password: PASSWORD })).status).toBe(401);
  });

  it('refuses deletion while an order is still in progress', async () => {
    const user = await createUser(h);
    const api = await login(h, user.email);
    const loc = await h.ctx.prisma.deliveryLocation.findFirstOrThrow();
    await h.ctx.prisma.order.create({
      data: {
        reference: 'STK-TEST-BBBBBB',
        userId: user.id,
        deliveryLocationName: loc.name,
        subtotalJmd: 0,
        deliveryFeeJmd: 0,
        totalJmd: 0,
        idempotencyKey: 'k2',
        requestHash: 'h',
      },
    });
    const res = await api.del('/users/me').send({ password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ACCOUNT_HAS_ACTIVE_ORDERS');
  });
});
