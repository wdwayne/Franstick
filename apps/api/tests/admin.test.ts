import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PASSWORD, agent, buildHarness, createUser, login, loggedInAdmin, loggedInCustomer, makeProduct, png, resetDb } from './helpers';
import type { Harness } from './helpers';

let h: Harness;
beforeAll(() => {
  h = buildHarness();
});
afterAll(() => h.close());
beforeEach(() => resetDb(h));

const stock = async (id: string) => (await h.ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;

describe('admin authorisation (ADM-01/13)', () => {
  it('every admin route rejects anonymous callers (401) and customers (403)', async () => {
    const cust = await loggedInCustomer(h);
    const id = '0b9b2d1e-5f6a-4c3d-8e7f-1a2b3c4d5e6f';
    const probes: [string, string][] = [
      ['get', '/admin/dashboard'],
      ['get', '/admin/products'],
      ['post', '/admin/products'],
      ['patch', `/admin/products/${id}`],
      ['patch', `/admin/products/${id}/inventory`],
      ['get', '/admin/orders'],
      ['patch', `/admin/orders/${id}/status`],
      ['get', '/admin/custom-requests'],
      ['get', '/admin/notifications'],
      ['post', '/admin/invitations'],
      ['get', '/admin/categories'],
    ];
    for (const [m, url] of probes) {
      const anon = await (agent(h) as never as Record<string, (u: string) => Promise<{ status: number }>>)[m]!(url);
      expect(anon.status, `anon ${m} ${url}`).toBe(401);
      const asCustomer = await (cust.api as never as Record<string, (u: string) => Promise<{ status: number }>>)[m]!(url);
      expect(asCustomer.status, `customer ${m} ${url}`).toBe(403);
    }
  });

  it('role is read fresh: a deactivated admin loses access immediately', async () => {
    const admin = await loggedInAdmin(h);
    expect((await admin.api.get('/admin/dashboard')).status).toBe(200);
    await h.ctx.prisma.user.update({ where: { id: admin.user.id }, data: { isActive: false } });
    expect((await admin.api.get('/admin/dashboard')).status).toBe(401);
  });
});

describe('products, images & inventory (ADM-02..06)', () => {
  it('creates a product with initial stock recorded in the ledger; stock is not editable via PATCH', async () => {
    const admin = await loggedInAdmin(h);
    const cat = (await admin.api.post('/admin/categories').send({ name: 'Island' })).body.data.category;
    expect((await admin.api.post('/admin/categories').send({ name: 'island' })).status).toBe(409); // case-insensitive unique
    const res = await admin.api
      .post('/admin/products')
      .send({ name: 'Palm accentset', description: 'Nice', priceJmd: 450, categoryId: cat.id, stockQuantity: 12 });
    expect(res.status).toBe(201);
    const p = res.body.data.product;
    expect(p).toMatchObject({ priceJmd: 450, stockQuantity: 12, isActive: true });
    expect(await h.ctx.prisma.inventoryMovement.findFirstOrThrow({ where: { productId: p.id } })).toMatchObject({
      quantityChange: 12,
      reason: 'INITIAL_STOCK',
    });
    expect((await admin.api.patch(`/admin/products/${p.id}`).send({ stockQuantity: 999 })).status).toBe(422);
    expect((await admin.api.patch(`/admin/products/${p.id}`).send({ priceJmd: 500 })).body.data.product.priceJmd).toBe(500);
    for (const bad of [{ priceJmd: -1 }, { priceJmd: 9.5 }, { name: '' }])
      expect((await admin.api.post('/admin/products').send({ name: 'X Y', priceJmd: 1, categoryId: cat.id, ...bad })).status).toBe(422);
  });

  it('AT-15: a negative adjustment that would go below zero is rejected and stock is unchanged', async () => {
    const admin = await loggedInAdmin(h);
    const p = await makeProduct(h, { stock: 3 });
    const res = await admin.api.patch(`/admin/products/${p.id}/inventory`).send({ quantityChange: -4, note: 'oops' });
    expect(res.status).toBe(422);
    expect(await stock(p.id)).toBe(3);
    expect(await h.ctx.prisma.inventoryMovement.count()).toBe(0);
    expect((await admin.api.patch(`/admin/products/${p.id}/inventory`).send({ quantityChange: 0 })).status).toBe(422);
    expect((await admin.api.patch(`/admin/products/${p.id}/inventory`).send({ quantityChange: 1.5 })).status).toBe(422);
  });

  it('ADM-06: each adjustment writes actor, reason, delta and an idempotency key; retries do not double-apply', async () => {
    const admin = await loggedInAdmin(h);
    const p = await makeProduct(h, { stock: 3 });
    const send = () =>
      admin.api.patch(`/admin/products/${p.id}/inventory`).set('Idempotency-Key', 'restock-0001-abc').send({ quantityChange: 7, note: 'delivery' });
    expect((await send()).status).toBe(201);
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(retry.body.data.replayed).toBe(true);
    expect(await stock(p.id)).toBe(10);
    const mv = await h.ctx.prisma.inventoryMovement.findFirstOrThrow({ where: { productId: p.id } });
    expect(mv).toMatchObject({ actorId: admin.user.id, reason: 'ADMIN_ADJUSTMENT', quantityChange: 7, note: 'delivery' });
    expect(mv.idempotencyKey).toContain('restock-0001-abc');
    const conflict = await admin.api.patch(`/admin/products/${p.id}/inventory`).set('Idempotency-Key', 'restock-0001-abc').send({ quantityChange: 99 });
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('concurrent adjustments never lose an update or dip below zero', async () => {
    const admin = await loggedInAdmin(h);
    const p = await makeProduct(h, { stock: 5 });
    const rs = await Promise.all(Array.from({ length: 10 }, () => admin.api.patch(`/admin/products/${p.id}/inventory`).send({ quantityChange: -1 })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(5);
    expect(await stock(p.id)).toBe(0);
  });

  it('ADM-03: max 5 images of max 5 MB, content-validated; public URLs resolve; deleting works', async () => {
    const admin = await loggedInAdmin(h);
    const p = await makeProduct(h);
    const up = (n: number) => {
      let r = admin.api.post(`/admin/products/${p.id}/images`);
      for (let i = 0; i < n; i++) r = r.attach('images', Buffer.alloc(0), { filename: 'x.png' });
      return r;
    };
    expect((await up(1)).status).toBe(422); // empty/invalid file
    const img = await png();
    const add = async (n: number) => {
      let r = admin.api.post(`/admin/products/${p.id}/images`);
      for (let i = 0; i < n; i++) r = r.attach('images', img, `i${i}.png`);
      return r;
    };
    const three = await add(3);
    expect(three.status).toBe(201);
    expect((await add(3)).status).toBe(422); // 3 + 3 > 5
    expect((await add(2)).status).toBe(201);
    expect((await add(1)).status).toBe(422);
    expect(await h.ctx.prisma.productImage.count({ where: { productId: p.id } })).toBe(5);
    const big = await admin.api.post(`/admin/products/${p.id}/images`).attach('images', Buffer.alloc(5 * 1024 * 1024 + 1, 1), 'big.png');
    expect(big.status).toBe(422);
    const imgs = (await agent(h).get(`/products/${p.id}`)).body.data.product.images;
    expect(imgs).toHaveLength(5);
    expect((await agent(h).raw.get(imgs[0].url)).status).toBe(200); // public catalogue image is reachable
    const del = await admin.api.del(`/admin/products/${p.id}/images/${imgs[0].id}`);
    expect(del.body.data.product.images).toHaveLength(4);
  });
});

describe('administrator invitations (ADM-11/12, AT-17)', () => {
  const invite = async (admin: Awaited<ReturnType<typeof loggedInAdmin>>, email: string) => {
    expect((await admin.api.post('/admin/invitations').send({ email })).status).toBe(201);
    await h.ctx.mail.drain();
    return h.mail.tokenFrom(email.toLowerCase())!; // emails are normalised before sending
  };

  it('a new person accepts with a one-time token, becomes ADMIN, and the token cannot be reused', async () => {
    const admin = await loggedInAdmin(h);
    const token = await invite(admin, 'New.Admin@Example.com');
    const inspect = await agent(h).post('/admin/invitations/inspect').send({ token });
    expect(inspect.body.data).toMatchObject({ email: 'new.admin@example.com', existingAccount: false });
    const missing = await agent(h).post('/admin/invitations/accept').send({ token });
    expect(missing.status).toBe(422); // needs name/phone/password for a brand-new account
    const done = await agent(h).post('/admin/invitations/accept').send({ token, name: 'New Admin', phone: '8765550111', password: PASSWORD });
    expect(done.status).toBe(200);
    const u = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'new.admin@example.com' } });
    expect(u).toMatchObject({ role: 'ADMIN', isVerified: true });
    const dup = await agent(h).post('/admin/invitations/accept').send({ token, name: 'X Y', phone: '8765550111', password: PASSWORD });
    expect(dup.status).toBe(422); // single use
    expect((await (await login(h, u.email)).get('/admin/dashboard')).status).toBe(200);
    expect((await h.ctx.prisma.adminInvitation.findFirstOrThrow()).tokenHash).not.toContain(token);
  });

  it('AT-17: an expired invitation is rejected and grants no privileges', async () => {
    const admin = await loggedInAdmin(h);
    const target = await createUser(h, { email: 'cust@example.com' });
    const token = await invite(admin, target.email);
    h.clock.advance(48 * 3_600_000 + 1000);
    const res = await agent(h).post('/admin/invitations/accept').send({ token });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    expect((await h.ctx.prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('CUSTOMER');
  });

  it('an existing customer is promoted only after token validation; a second invite revokes the first; admins can revoke', async () => {
    const admin = await loggedInAdmin(h);
    const target = await createUser(h, { email: 'cust2@example.com' });
    const first = await invite(admin, target.email);
    h.mail.reset();
    const second = await invite(admin, target.email);
    expect((await agent(h).post('/admin/invitations/accept').send({ token: first })).status).toBe(422); // superseded
    expect((await h.ctx.prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('CUSTOMER');
    expect((await agent(h).post('/admin/invitations/accept').send({ token: second })).status).toBe(200);
    expect((await h.ctx.prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('ADMIN');
    expect((await admin.api.post('/admin/invitations').send({ email: target.email })).status).toBe(409); // already an admin
    const inv = (await admin.api.get('/admin/invitations')).body.data.invitations;
    expect(inv.map((i: { status: string }) => i.status).sort()).toEqual(['ACCEPTED', 'REVOKED']);
  });

  it('there is no way to self-promote: role is never accepted from the client', async () => {
    const cust = await loggedInCustomer(h);
    expect((await cust.api.patch('/users/me').send({ role: 'ADMIN' })).status).toBe(422);
    expect(
      (await agent(h).post('/auth/register').send({ name: 'Mal Lory', email: 'mal@example.com', phone: '8765550100', password: PASSWORD, role: 'ADMIN' }))
        .status,
    ).toBe(422);
    expect((await cust.api.post('/admin/invitations').send({ email: 'x@example.com' })).status).toBe(403);
  });

  it('a retried invitation email mints a fresh token instead of storing the old one', async () => {
    const admin = await loggedInAdmin(h);
    h.mail.failing = true;
    await admin.api.post('/admin/invitations').send({ email: 'later@example.com' });
    await h.ctx.mail.drain();
    h.mail.failing = false;
    const failed = await h.ctx.prisma.emailNotification.findFirstOrThrow({ where: { template: 'ADMIN_INVITATION' } });
    await admin.api.post(`/admin/notifications/${failed.id}/retry`).send();
    const token = h.mail.tokenFrom('later@example.com')!;
    expect((await agent(h).post('/admin/invitations/inspect').send({ token })).status).toBe(200);
  });
});

describe('dashboard & db-level safety nets', () => {
  it('dashboard aggregates counts and low stock', async () => {
    const admin = await loggedInAdmin(h);
    await makeProduct(h, { name: 'Almost Gone', stock: 2 });
    const d = (await admin.api.get('/admin/dashboard')).body.data;
    expect(d.orders.PROCESSING).toBe(0);
    expect(d.lowStock[0]).toMatchObject({ name: 'Almost Gone', stockQuantity: 2 });
  });

  it('the database itself refuses invalid states even if application code were wrong', async () => {
    const p = await makeProduct(h, { stock: 1 });
    const user = await createUser(h);
    const sql = (q: string) => h.ctx.prisma.$executeRawUnsafe(q);
    await expect(sql(`UPDATE "Product" SET "stockQuantity" = -1 WHERE id = '${p.id}'`)).rejects.toThrow(); // BR-03
    await expect(sql(`UPDATE "User" SET email = 'MiXeD@Example.com' WHERE id = '${user.id}'`)).rejects.toThrow(); // AUTH-02
    const cart = await h.ctx.prisma.cart.create({ data: { userId: user.id } });
    await expect(
      sql(`INSERT INTO "CartItem"(id,"cartId","productId","quoteId",quantity) VALUES (gen_random_uuid(),'${cart.id}','${p.id}',gen_random_uuid(),1)`),
    ).rejects.toThrow(); // exactly one ref
    await expect(sql(`INSERT INTO "CartItem"(id,"cartId","productId",quantity) VALUES (gen_random_uuid(),'${cart.id}','${p.id}',0)`)).rejects.toThrow(); // quantity > 0
    await h.ctx.prisma.cartItem.create({ data: { cartId: cart.id, productId: p.id, quantity: 1 } });
    await expect(h.ctx.prisma.cartItem.create({ data: { cartId: cart.id, productId: p.id, quantity: 1 } })).rejects.toThrow(); // one line per product per cart
    const loc = await h.ctx.prisma.deliveryLocation.findFirstOrThrow();
    await expect(
      sql(
        `INSERT INTO "Order"(id,reference,"userId","deliveryLocationName","subtotalJmd","deliveryFeeJmd","totalJmd","idempotencyKey","requestHash","updatedAt") VALUES (gen_random_uuid(),'R1','${user.id}','${loc.name}',100,100,999,'k','h',now())`,
      ),
    ).rejects.toThrow(); // total = subtotal + fee
    await expect(
      sql(
        `INSERT INTO "InventoryMovement"(id,"productId","quantityChange",reason,"idempotencyKey") VALUES (gen_random_uuid(),'${p.id}',0,'ADMIN_ADJUSTMENT','z')`,
      ),
    ).rejects.toThrow();
  });

  it('BR-06: the partial unique index allows only one ISSUED/ACCEPTED quote per request, but any number of historic ones', async () => {
    const admin = await createUser(h, { role: 'ADMIN' });
    const user = await createUser(h);
    const r = await h.ctx.prisma.customRequest.create({ data: { userId: user.id, description: 'A thing to quote on' } });
    const mk = (status: 'ISSUED' | 'EXPIRED' | 'ACCEPTED') =>
      h.ctx.prisma.quote.create({ data: { requestId: r.id, issuerId: admin.id, amountJmd: 100, status, expiresAt: new Date(Date.now() + 1e9) } });
    await mk('EXPIRED');
    await mk('EXPIRED');
    await mk('ISSUED');
    await expect(mk('ACCEPTED')).rejects.toThrow();
    await expect(mk('ISSUED')).rejects.toThrow();
  });
});
