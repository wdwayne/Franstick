import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { buildApp } from '../src/app';
import { createContext } from '../src/bootstrap';
import { createLimiters } from '../src/middleware/rateLimit';
import { loadEnv } from '../src/config/env';
import type { AppContext } from '../src/context';
import { MemoryProvider } from '../src/modules/notifications/provider';
import { LocalDiskStorage } from '../src/storage';
import { Clock } from '../src/utils/clock';
import { hashPassword } from '../src/utils/password';

export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://sticker:sticker@localhost:5432/sticker_test';
export const PASSWORD = 'correct horse battery staple';

export interface Harness {
  ctx: AppContext;
  app: ReturnType<typeof buildApp>['app'];
  mail: MemoryProvider;
  clock: Clock;
  close: () => Promise<void>;
}

export function buildHarness(opts: { rateLimits?: boolean } = {}): Harness {
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB,
    SESSION_SECRET: 'x'.repeat(40),
    FRONTEND_URL: 'http://localhost:5173',
    EMAIL_PROVIDER: 'memory',
    LOG_LEVEL: 'silent',
    RATE_LIMIT_DISABLED: 'true',
  });
  const mail = new MemoryProvider();
  const clock = new Clock();
  const storage = new LocalDiskStorage(mkdtempSync(path.join(os.tmpdir(), 'sticker-test-')));
  const ctx = createContext(env, { email: mail, clock, storage });
  const built = buildApp(ctx, { limiters: opts.rateLimits ? createLimiters(env, { enabled: true }) : undefined });
  return {
    ctx,
    app: built.app,
    mail,
    clock,
    close: async () => {
      await ctx.mail.drain();
      await built.close();
      await ctx.prisma.$disconnect();
    },
  };
}

export async function resetDb(h: Harness) {
  await h.ctx.mail.drain();
  await h.ctx.prisma.$executeRawUnsafe(
    `TRUNCATE "OrderStatusHistory","InventoryMovement","OrderItem","Order","CartItem","Cart","Quote","CustomRequestImage","CustomRequest","ProductImage","Product","Category",
     "EmailNotification","EmailVerificationToken","PasswordResetToken","AdminInvitation","StorageCleanupTask","DeliveryLocation","session","User" RESTART IDENTITY CASCADE`,
  );
  h.mail.reset();
  h.clock.reset();
  await h.ctx.prisma.deliveryLocation.createMany({
    data: [
      { name: 'Kingston', deliveryFeeJmd: 100 },
      { name: 'Christiana', deliveryFeeJmd: 100 },
      { name: 'Mandeville', deliveryFeeJmd: 0 },
    ],
  });
}

/** supertest agent that always sends the CSRF header and keeps cookies. */
export function agent(h: Harness) {
  const a = request.agent(h.app);
  const wrap = (m: 'get' | 'post' | 'patch' | 'delete' | 'put') => (url: string) => a[m](`/api/v1${url}`).set('X-Requested-With', 'sticker-web');
  return { get: wrap('get'), post: wrap('post'), patch: wrap('patch'), del: wrap('delete'), raw: a };
}
export type Agent = ReturnType<typeof agent>;

let n = 0;
export async function createUser(h: Harness, o: { email?: string; role?: 'CUSTOMER' | 'ADMIN'; verified?: boolean } = {}) {
  n += 1;
  return h.ctx.prisma.user.create({
    data: {
      name: `User ${n}`,
      email: o.email ?? `user${n}@example.com`,
      phone: '8765550100',
      passwordHash: await hashPassword(PASSWORD),
      role: o.role ?? 'CUSTOMER',
      isVerified: o.verified ?? true,
    },
  });
}
export async function login(h: Harness, email: string): Promise<Agent> {
  const a = agent(h);
  const res = await a.post('/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return a;
}
export async function loggedInCustomer(h: Harness, email?: string) {
  const user = await createUser(h, { email });
  return { user, api: await login(h, user.email) };
}
export async function loggedInAdmin(h: Harness) {
  const user = await createUser(h, { role: 'ADMIN' });
  return { user, api: await login(h, user.email) };
}

export async function makeProduct(h: Harness, o: { name?: string; priceJmd?: number; stock?: number; active?: boolean } = {}) {
  const cat = (await h.ctx.prisma.category.findFirst()) ?? (await h.ctx.prisma.category.create({ data: { name: 'General' } }));
  return h.ctx.prisma.product.create({
    data: { name: o.name ?? `Sticker ${++n}`, priceJmd: o.priceJmd ?? 500, stockQuantity: o.stock ?? 10, isActive: o.active ?? true, categoryId: cat.id },
  });
}
export const location = (h: Harness, name = 'Kingston') => h.ctx.prisma.deliveryLocation.findUniqueOrThrow({ where: { name } });

export const png = (color = '#ff0000') =>
  sharp({ create: { width: 32, height: 32, channels: 3, background: color } })
    .png()
    .toBuffer();
export const jpeg = () =>
  sharp({ create: { width: 32, height: 32, channels: 3, background: '#00ff00' } })
    .jpeg()
    .toBuffer();

let k = 0;
export const idem = () => `test-key-${Date.now()}-${++k}-abcdefgh`;

/** Drive a request all the way to an ACCEPTED quote ready for the cart. */
export async function acceptedQuote(h: Harness, customer: { api: Agent; user: { id: string } }, admin: { api: Agent }, amount = 2500) {
  const created = await customer.api
    .post('/custom-requests')
    .field('description', 'A dancing hummingbird sticker, 3 inch')
    .attach('images', await png(), 'a.png');
  const reqId = created.body.data.request.id as string;
  await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
  const q = await admin.api.post(`/admin/custom-requests/${reqId}/quotes`).send({ amountJmd: amount });
  const quoteId = q.body.data.quote.id as string;
  await customer.api.post(`/quotes/${quoteId}/accept`).send();
  return { reqId, quoteId };
}
