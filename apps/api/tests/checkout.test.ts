import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acceptedQuote, agent, buildHarness, idem, loggedInAdmin, loggedInCustomer, location, makeProduct, resetDb } from './helpers';
import type { Agent, Harness } from './helpers';

let h: Harness;
beforeAll(() => {
  h = buildHarness();
});
afterAll(() => h.close());
beforeEach(() => resetDb(h));

const place = (api: Agent, deliveryLocationId: string, key = idem()) => api.post('/orders').set('Idempotency-Key', key).send({ deliveryLocationId });
const stockOf = async (id: string) => (await h.ctx.prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity;
const add = (api: Agent, productId: string, quantity = 1) => api.post('/cart/items').send({ productId, quantity });

describe('checkout (ORD-01..14)', () => {
  it('creates an order with server-calculated totals, deducts stock, writes the ledger and clears the cart', async () => {
    const { api, user } = await loggedInCustomer(h);
    const p = await makeProduct(h, { priceJmd: 500, stock: 10 });
    await add(api, p.id, 2);
    const loc = await location(h, 'Kingston');
    const res = await place(api, loc.id);
    expect(res.status).toBe(201);
    const o = res.body.data.order;
    expect(o).toMatchObject({
      status: 'PROCESSING',
      paymentMethod: 'COD',
      deliveryLocationName: 'Kingston',
      subtotalJmd: 1000,
      deliveryFeeJmd: 100,
      totalJmd: 1100,
    });
    expect(o.reference).toMatch(/^STK-\d{6}-[A-Z2-9]{6}$/); // ORD-11
    expect(o.items[0]).toMatchObject({ name: p.name, unitPriceJmd: 500, quantity: 2, lineTotalJmd: 1000 });
    expect(await stockOf(p.id)).toBe(8);
    const mv = await h.ctx.prisma.inventoryMovement.findMany({ where: { productId: p.id } });
    expect(mv).toHaveLength(1);
    expect(mv[0]).toMatchObject({ quantityChange: -2, reason: 'ORDER_PLACED', orderId: o.id, actorId: user.id });
    expect((await api.get('/cart')).body.data.cart.items).toHaveLength(0);
    expect(o.history).toHaveLength(1);
    // MAIL-03 / ORD-12: confirmation shows reference, items, location, fee, total and COD
    await h.ctx.mail.drain();
    const body = h.mail.last(user.email)!.text;
    for (const s of [o.reference, p.name, 'Kingston', 'Total: J$1,100', 'Cash on delivery']) expect(body).toContain(s);
  });

  it('applies the per-location fee, including free Mandeville (BR-09)', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h, { priceJmd: 300 });
    await add(api, p.id);
    const res = await place(api, (await location(h, 'Mandeville')).id);
    expect(res.body.data.order).toMatchObject({ deliveryFeeJmd: 0, totalJmd: 300 });
  });

  it('never accepts client money and rejects unsupported locations (ORD-03/06)', async () => {
    const { api } = await loggedInCustomer(h);
    await add(api, (await makeProduct(h)).id);
    const loc = await location(h);
    expect((await api.post('/orders').set('Idempotency-Key', idem()).send({ deliveryLocationId: loc.id, totalJmd: 1, deliveryFeeJmd: 0 })).status).toBe(422);
    expect((await place(api, '0b9b2d1e-5f6a-4c3d-8e7f-1a2b3c4d5e6f')).body.error.code).toBe('VALIDATION_ERROR');
    await h.ctx.prisma.deliveryLocation.update({ where: { id: loc.id }, data: { isActive: false } });
    expect((await place(api, loc.id)).status).toBe(422);
    expect(await h.ctx.prisma.order.count()).toBe(0);
  });

  it('requires an Idempotency-Key and a non-empty cart', async () => {
    const { api } = await loggedInCustomer(h);
    const loc = await location(h);
    expect((await api.post('/orders').send({ deliveryLocationId: loc.id })).status).toBe(400);
    const empty = await place(api, loc.id);
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('CART_EMPTY');
  });

  it('AT-06: insufficient stock creates no order and deducts nothing - even for the other lines (ORD-09)', async () => {
    const { api } = await loggedInCustomer(h);
    const a = await makeProduct(h, { stock: 5 });
    const b = await makeProduct(h, { stock: 5 });
    await add(api, a.id, 2);
    await add(api, b.id, 3);
    await h.ctx.prisma.product.update({ where: { id: b.id }, data: { stockQuantity: 1 } }); // someone else bought them meanwhile
    const res = await place(api, (await location(h)).id);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { productId: b.id, available: 1 } });
    expect(await h.ctx.prisma.order.count()).toBe(0);
    expect(await stockOf(a.id)).toBe(5); // untouched
    expect((await api.get('/cart')).body.data.cart.items).toHaveLength(2); // cart preserved for the customer to fix
  });

  it('refuses inactive products at checkout (BR-04)', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h);
    await add(api, p.id);
    await h.ctx.prisma.product.update({ where: { id: p.id }, data: { isActive: false } });
    expect((await place(api, (await location(h)).id)).body.error.code).toBe('PRODUCT_UNAVAILABLE');
  });

  it('ORD-14: order lines are snapshots - later product edits and deactivation do not change history', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h, { name: 'Original Name', priceJmd: 400 });
    await add(api, p.id);
    const id = (await place(api, (await location(h)).id)).body.data.order.id;
    await h.ctx.prisma.product.update({ where: { id: p.id }, data: { name: 'Renamed', priceJmd: 999, isActive: false } });
    const o = (await api.get(`/orders/${id}`)).body.data.order;
    expect(o.items[0]).toMatchObject({ name: 'Original Name', unitPriceJmd: 400, lineTotalJmd: 400 });
    expect(o.totalJmd).toBe(500);
  });
});

describe('concurrency & idempotency', () => {
  it('AT-05: two customers racing for the final unit - exactly one wins, stock never negative', async () => {
    const p = await makeProduct(h, { stock: 1 });
    const loc = await location(h);
    const [a, b] = [await loggedInCustomer(h), await loggedInCustomer(h)];
    await add(a.api, p.id);
    await add(b.api, p.id); // both carts legitimately hold the last unit
    const results = await Promise.all([place(a.api, loc.id), place(b.api, loc.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(p.id)).toBe(0);
    expect(await h.ctx.prisma.order.count()).toBe(1);
  });

  it('stress: 8 customers, 3 units - exactly 3 orders succeed and stock lands on exactly zero', async () => {
    const p = await makeProduct(h, { stock: 3 });
    const loc = await location(h);
    const buyers = await Promise.all(Array.from({ length: 8 }, () => loggedInCustomer(h)));
    for (const b of buyers) await add(b.api, p.id);
    const results = await Promise.all(buyers.map((b) => place(b.api, loc.id)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(5);
    expect(await stockOf(p.id)).toBe(0);
    expect(await h.ctx.prisma.inventoryMovement.count({ where: { reason: 'ORDER_PLACED' } })).toBe(3);
  });

  it('AT-18: the same Idempotency-Key never creates a second order or a second deduction', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h, { stock: 5, priceJmd: 200 });
    await add(api, p.id, 2);
    const loc = await location(h);
    const key = idem();
    const first = await place(api, loc.id, key);
    const retry = await place(api, loc.id, key);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body.data.replayed).toBe(true);
    expect(retry.body.data.order.id).toBe(first.body.data.order.id);
    expect(await h.ctx.prisma.order.count()).toBe(1);
    expect(await stockOf(p.id)).toBe(3);
    const conflict = await place(api, (await location(h, 'Mandeville')).id, key); // same key, different request
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('three simultaneous submits with one key (double-click / flaky network) still make one order', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h, { stock: 5 });
    await add(api, p.id);
    const loc = await location(h);
    const key = idem();
    const rs = await Promise.all([place(api, loc.id, key), place(api, loc.id, key), place(api, loc.id, key)]);
    expect(rs.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(rs.map((r) => r.body.data.order.id)).size).toBe(1);
    expect(await h.ctx.prisma.order.count()).toBe(1);
    expect(await stockOf(p.id)).toBe(4);
  });
});

describe('mixed orders with custom quotes (ORD-02, CUS-16/17)', () => {
  it('AT-08: products + two accepted quotes become ONE order; quotes are consumed exactly once (AT-10)', async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const p = await makeProduct(h, { priceJmd: 500, stock: 4 });
    const q1 = await acceptedQuote(h, cust, admin, 2500);
    const q2 = await acceptedQuote(h, cust, admin, 1800);
    await add(cust.api, p.id, 2);
    expect((await cust.api.post('/cart/items').send({ quoteId: q1.quoteId })).status).toBe(201);
    await cust.api.post('/cart/items').send({ quoteId: q2.quoteId });
    const res = await place(cust.api, (await location(h, 'Christiana')).id);
    expect(res.status).toBe(201);
    const o = res.body.data.order;
    expect(o).toMatchObject({ subtotalJmd: 1000 + 2500 + 1800, deliveryFeeJmd: 100, totalJmd: 5400 }); // BR-10
    expect(o.items.filter((i: { type: string }) => i.type === 'QUOTE')).toHaveLength(2);
    expect(await stockOf(p.id)).toBe(2); // only the catalogue line touched stock
    expect(await h.ctx.prisma.inventoryMovement.count()).toBe(1);
    for (const q of [q1, q2]) {
      expect((await h.ctx.prisma.quote.findUniqueOrThrow({ where: { id: q.quoteId } })).status).toBe('PURCHASED');
      expect((await h.ctx.prisma.customRequest.findUniqueOrThrow({ where: { id: q.reqId } })).status).toBe('ORDERED');
    }
    const again = await cust.api.post('/cart/items').send({ quoteId: q1.quoteId });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('QUOTE_ALREADY_PURCHASED');
  });

  it('AT-09: an accepted quote past its checkout window is rejected and nothing is created or deducted', async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const p = await makeProduct(h, { stock: 5 });
    const { quoteId } = await acceptedQuote(h, cust, admin);
    await cust.api.post('/cart/items').send({ quoteId });
    await add(cust.api, p.id);
    h.clock.advance(7 * 86_400_000 + 1000);
    const res = await place(cust.api, (await location(h)).id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('QUOTE_EXPIRED');
    expect(await h.ctx.prisma.order.count()).toBe(0);
    expect(await stockOf(p.id)).toBe(5);
    const cart = (await cust.api.get('/cart')).body.data.cart;
    expect(cart.items.find((i: { type: string }) => i.type === 'QUOTE').issue).toBe('QUOTE_EXPIRED'); // CART-10
  });

  it('a quote is single-cart and owner-only (CART-06/BR-14)', async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const other = await loggedInCustomer(h);
    const { quoteId } = await acceptedQuote(h, cust, admin);
    expect((await other.api.post('/cart/items').send({ quoteId })).status).toBe(404);
    expect((await cust.api.post('/cart/items').send({ quoteId })).status).toBe(201);
    expect((await cust.api.post('/cart/items').send({ quoteId })).body.error.code).toBe('QUOTE_ALREADY_IN_CART');
  });
});

describe('cancellation & status (ORD-15..20)', () => {
  const orderWith = async (stock = 5, qty = 2) => {
    const cust = await loggedInCustomer(h);
    const p = await makeProduct(h, { stock, priceJmd: 100 });
    await add(cust.api, p.id, qty);
    const o = (await place(cust.api, (await location(h)).id)).body.data.order;
    return { cust, p, o };
  };

  it('AT-11: customer cancels a Processing order; stock is restored exactly once; email sent', async () => {
    const { cust, p, o } = await orderWith();
    expect(await stockOf(p.id)).toBe(3);
    const res = await cust.api.post(`/orders/${o.id}/cancel`).send();
    expect(res.status).toBe(200);
    expect(res.body.data.order.status).toBe('CANCELLED');
    expect(await stockOf(p.id)).toBe(5);
    const again = await cust.api.post(`/orders/${o.id}/cancel`).send();
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ORDER_NOT_CANCELLABLE');
    expect(await stockOf(p.id)).toBe(5); // not restored twice
    const mv = await h.ctx.prisma.inventoryMovement.findMany({ where: { reason: 'ORDER_CANCELLED' } });
    expect(mv).toHaveLength(1);
    const hist = await h.ctx.prisma.orderStatusHistory.findMany({ where: { orderId: o.id }, orderBy: { changedAt: 'asc' } });
    expect(hist.map((x) => x.newStatus)).toEqual(['PROCESSING', 'CANCELLED']);
    await h.ctx.mail.drain();
    expect(h.mail.sent.some((m) => /cancelled/i.test(m.subject))).toBe(true);
  });

  it('two simultaneous cancels restore stock once (BR-12)', async () => {
    const { cust, p, o } = await orderWith();
    const rs = await Promise.all([
      cust.api.post(`/orders/${o.id}/cancel`).send(),
      cust.api.post(`/orders/${o.id}/cancel`).send(),
      cust.api.post(`/orders/${o.id}/cancel`).send(),
    ]);
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await stockOf(p.id)).toBe(5);
  });

  it('cancelling a mixed order restores catalogue stock only; the quote stays consumed (ORD-19)', async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const p = await makeProduct(h, { stock: 5 });
    const { quoteId } = await acceptedQuote(h, cust, admin);
    await add(cust.api, p.id, 1);
    await cust.api.post('/cart/items').send({ quoteId });
    const o = (await place(cust.api, (await location(h)).id)).body.data.order;
    await cust.api.post(`/orders/${o.id}/cancel`).send();
    expect(await stockOf(p.id)).toBe(5);
    expect(await h.ctx.prisma.inventoryMovement.count({ where: { reason: 'ORDER_CANCELLED' } })).toBe(1);
    expect((await h.ctx.prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).status).toBe('PURCHASED');
  });

  it('admin drives the status machine; illegal moves are refused; every step is in the history (ORD-16, ADM-07/08)', async () => {
    const admin = await loggedInAdmin(h);
    const { cust, o } = await orderWith();
    const move = (to: string) => admin.api.patch(`/admin/orders/${o.id}/status`).send({ newStatus: to });
    expect((await move('DISPATCHED')).body.error.code).toBe('INVALID_STATUS_TRANSITION'); // can't skip Preparing
    expect((await move('PREPARING')).status).toBe(200);
    expect((await move('DISPATCHED')).status).toBe(200);
    await h.ctx.mail.drain();
    expect(h.mail.sent.some((m) => /on its way/i.test(m.subject))).toBe(true); // MAIL-05
    expect((await move('CANCELLED')).status).toBe(409); // too late
    expect((await cust.api.post(`/orders/${o.id}/cancel`).send()).body.error.code).toBe('ORDER_NOT_CANCELLABLE'); // AT-12
    expect((await move('DELIVERED')).status).toBe(200);
    expect((await move('PROCESSING')).status).toBe(409); // terminal
    const hist = (await admin.api.get(`/orders/${o.id}`)).body.data.order.history.map((x: { newStatus: string }) => x.newStatus);
    expect(hist).toEqual(['PROCESSING', 'PREPARING', 'DISPATCHED', 'DELIVERED']);
  });

  it('AT-12: a Dispatched order cannot be cancelled and stock is not restored', async () => {
    const admin = await loggedInAdmin(h);
    const { cust, p, o } = await orderWith();
    await admin.api.patch(`/admin/orders/${o.id}/status`).send({ newStatus: 'PREPARING' });
    await admin.api.patch(`/admin/orders/${o.id}/status`).send({ newStatus: 'DISPATCHED' });
    const res = await cust.api.post(`/orders/${o.id}/cancel`).send();
    expect(res.status).toBe(409);
    expect(await stockOf(p.id)).toBe(3);
  });

  it('admin cancellation also restores stock through the same single code path', async () => {
    const admin = await loggedInAdmin(h);
    const { p, o } = await orderWith();
    expect((await admin.api.patch(`/admin/orders/${o.id}/status`).send({ newStatus: 'CANCELLED', note: 'Out of vinyl' })).status).toBe(200);
    expect(await stockOf(p.id)).toBe(5);
  });
});

describe('order privacy & notification resilience', () => {
  it('AT-04: customers see only their own orders; others get a non-disclosing 404; admins can see all', async () => {
    const a = await loggedInCustomer(h);
    const b = await loggedInCustomer(h);
    const admin = await loggedInAdmin(h);
    await add(a.api, (await makeProduct(h)).id);
    const o = (await place(a.api, (await location(h)).id)).body.data.order;
    expect((await b.api.get(`/orders/${o.id}`)).status).toBe(404);
    expect((await b.api.post(`/orders/${o.id}/cancel`).send()).status).toBe(404);
    expect((await b.api.get('/orders')).body.data.total).toBe(0);
    expect((await a.api.get('/orders')).body.data.total).toBe(1);
    expect((await agent(h).get(`/orders/${o.id}`)).status).toBe(401);
    const asAdmin = (await admin.api.get(`/orders/${o.id}`)).body.data.order;
    expect(asAdmin.customer.email).toBe(a.user.email);
  });

  it('AT-13: if the email provider is down the order still succeeds; the failure is recorded and can be retried', async () => {
    const admin = await loggedInAdmin(h);
    const { api, user } = await loggedInCustomer(h);
    await add(api, (await makeProduct(h)).id);
    h.mail.failing = true;
    const res = await place(api, (await location(h)).id);
    expect(res.status).toBe(201); // business transaction unaffected (MAIL-09)
    await h.ctx.mail.drain();
    const failed = await h.ctx.prisma.emailNotification.findFirstOrThrow({ where: { template: 'ORDER_CONFIRMATION' } });
    expect(failed).toMatchObject({ status: 'FAILED', attempts: 1, recipient: user.email });
    expect(failed.lastError).toContain('Simulated provider outage');
    expect(failed.nextAttemptAt).not.toBeNull();

    h.mail.failing = false;
    const listed = await admin.api.get('/admin/notifications?status=FAILED');
    expect(listed.body.data.items.map((n: { id: string }) => n.id)).toContain(failed.id);
    const retried = await admin.api.post(`/admin/notifications/${failed.id}/retry`).send();
    expect(retried.body.data.notification).toMatchObject({ status: 'SENT', attempts: 2 });
    expect((await admin.api.post(`/admin/notifications/${failed.id}/retry`).send()).status).toBe(409); // only FAILED rows retry
  });

  it('the background sweep retries due failures with backoff', async () => {
    const { api } = await loggedInCustomer(h);
    await add(api, (await makeProduct(h)).id);
    h.mail.failing = true;
    await place(api, (await location(h)).id);
    await h.ctx.mail.drain();
    h.mail.failing = false;
    expect(await h.ctx.mail.sweep()).toBe(0); // not due yet (backoff)
    h.clock.advance(61_000);
    expect(await h.ctx.mail.sweep()).toBe(1);
    expect((await h.ctx.prisma.emailNotification.findFirstOrThrow({ where: { template: 'ORDER_CONFIRMATION' } })).status).toBe('SENT');
  });
});
