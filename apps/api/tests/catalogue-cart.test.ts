import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { agent, buildHarness, loggedInAdmin, loggedInCustomer, makeProduct, resetDb } from './helpers';
import type { Harness } from './helpers';

let h: Harness;
beforeAll(() => {
  h = buildHarness();
});
afterAll(() => h.close());
beforeEach(() => resetDb(h));

describe('public catalogue (CAT-01..08)', () => {
  it('lists only active products, searchable, filterable and sortable, with pagination', async () => {
    const cat = await h.ctx.prisma.category.create({ data: { name: 'Animals' } });
    const other = await h.ctx.prisma.category.create({ data: { name: 'Food' } });
    for (const [name, price, c] of [
      ['Cat Sticker', 300, cat],
      ['Dog Sticker', 200, cat],
      ['Jerk Chicken', 900, other],
    ] as const) {
      await h.ctx.prisma.product.create({ data: { name, priceJmd: price, stockQuantity: 5, categoryId: c.id } });
    }
    await h.ctx.prisma.product.create({ data: { name: 'Hidden Sticker', priceJmd: 1, stockQuantity: 5, categoryId: cat.id, isActive: false } });
    const api = agent(h);

    const all = (await api.get('/products')).body.data;
    expect(all.total).toBe(3); // inactive product never shown (CAT-07)
    expect(all.items.map((p: { name: string }) => p.name)).not.toContain('Hidden Sticker');
    expect(all.items[0]).not.toHaveProperty('stockQuantity'); // exact stock isn't public

    expect((await api.get('/products?q=dog')).body.data.items).toHaveLength(1); // case-insensitive search
    expect((await api.get(`/products?categoryId=${other.id}`)).body.data.items[0].name).toBe('Jerk Chicken');
    const asc = (await api.get('/products?sort=price_asc')).body.data.items.map((p: { priceJmd: number }) => p.priceJmd);
    expect(asc).toEqual([200, 300, 900]);
    const desc = (await api.get('/products?sort=price_desc')).body.data.items.map((p: { priceJmd: number }) => p.priceJmd);
    expect(desc).toEqual([900, 300, 200]);

    const page = (await api.get('/products?pageSize=2&page=2&sort=price_asc')).body.data;
    expect(page.items).toHaveLength(1);
    expect(page.totalPages).toBe(2);
    expect((await api.get('/products?pageSize=101')).status).toBe(422); // max 100 (CAT-05)
    expect((await api.get('/products')).body.data.pageSize).toBe(20); // default 20
  });

  it('shows out-of-stock products as unavailable but visible (CAT-06), and hides inactive detail pages', async () => {
    const out = await makeProduct(h, { stock: 0 });
    const gone = await makeProduct(h, { active: false });
    const api = agent(h);
    expect((await api.get(`/products/${out.id}`)).body.data.product.inStock).toBe(false);
    expect((await api.get(`/products/${gone.id}`)).status).toBe(404);
    expect((await api.get('/products/not-a-uuid')).status).toBe(404);
  });

  it('AT-14: admin deactivation hides the product and blocks purchase', async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const p = await makeProduct(h);
    expect((await cust.api.post('/cart/items').send({ productId: p.id, quantity: 1 })).status).toBe(201);
    expect((await admin.api.patch(`/admin/products/${p.id}/status`).send({ isActive: false })).status).toBe(200);
    expect((await agent(h).get(`/products/${p.id}`)).status).toBe(404);
    expect((await agent(h).get('/products')).body.data.total).toBe(0);
    const again = await cust.api.post('/cart/items').send({ productId: p.id, quantity: 1 });
    expect(again.body.error.code).toBe('PRODUCT_UNAVAILABLE');
    const cart = (await cust.api.get('/cart')).body.data.cart; // existing cart line is flagged, not silently dropped
    expect(cart.items[0].issue).toBe('PRODUCT_UNAVAILABLE');
    expect(cart.subtotalJmd).toBe(0);
  });
});

describe('cart (CART-01..10)', () => {
  it('requires a signed-in verified customer', async () => {
    expect((await agent(h).get('/cart')).status).toBe(401);
    const admin = await loggedInAdmin(h);
    expect((await admin.api.get('/cart')).status).toBe(403);
  });

  it('adds, updates and removes items with server-side prices and line totals', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await makeProduct(h, { priceJmd: 450, stock: 10 });
    await api.post('/cart/items').send({ productId: p.id, quantity: 2 });
    await api.post('/cart/items').send({ productId: p.id, quantity: 1 }); // adds to the same line
    let cart = (await api.get('/cart')).body.data.cart;
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0]).toMatchObject({ quantity: 3, unitPriceJmd: 450, lineTotalJmd: 1350 });
    expect(cart.subtotalJmd).toBe(1350);

    await h.ctx.prisma.product.update({ where: { id: p.id }, data: { priceJmd: 500 } }); // price changed on the server
    cart = (await api.get('/cart')).body.data.cart;
    expect(cart.subtotalJmd).toBe(1500);

    const itemId = cart.items[0].id;
    expect((await api.patch(`/cart/items/${itemId}`).send({ quantity: 11 })).body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await api.patch(`/cart/items/${itemId}`).send({ quantity: 5 })).body.data.cart.items[0].quantity).toBe(5);
    expect((await api.del(`/cart/items/${itemId}`)).body.data.cart.items).toHaveLength(0);
  });

  it('refuses out-of-stock adds, strange quantities and extra fields', async () => {
    const { api } = await loggedInCustomer(h);
    const out = await makeProduct(h, { stock: 0 });
    const ok = await makeProduct(h);
    const r = await api.post('/cart/items').send({ productId: out.id, quantity: 1 });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 0 } });
    expect((await api.post('/cart/items').send({ productId: ok.id, quantity: 0 })).status).toBe(422);
    expect((await api.post('/cart/items').send({ productId: ok.id, quantity: 1.5 })).status).toBe(422);
    expect((await api.post('/cart/items').send({ productId: ok.id, quantity: 1, priceJmd: 1 })).status).toBe(422); // client price is rejected outright
  });

  it("BR-14: a customer cannot touch another customer's cart item", async () => {
    const a = await loggedInCustomer(h);
    const b = await loggedInCustomer(h);
    const p = await makeProduct(h);
    const added = await a.api.post('/cart/items').send({ productId: p.id, quantity: 1 });
    const itemId = added.body.data.cart.items[0].id;
    expect((await b.api.del(`/cart/items/${itemId}`)).status).toBe(404);
    expect((await b.api.patch(`/cart/items/${itemId}`).send({ quantity: 2 })).status).toBe(404);
  });

  it('AT-07: guest cart merge combines duplicates, caps to stock, refreshes prices and reports adjustments', async () => {
    const { api } = await loggedInCustomer(h);
    const a = await makeProduct(h, { priceJmd: 400, stock: 5 });
    const b = await makeProduct(h, { priceJmd: 700, stock: 2 });
    const dead = await makeProduct(h, { active: false });
    await api.post('/cart/items').send({ productId: a.id, quantity: 2 }); // already in the account cart

    const res = await api.post('/cart/merge').send({
      items: [
        { productId: a.id, quantity: 2 },
        { productId: a.id, quantity: 2 },
        { productId: b.id, quantity: 9 },
        { productId: dead.id, quantity: 1 },
      ],
    });
    expect(res.status).toBe(200);
    const { cart, adjustments } = res.body.data;
    const byProduct = Object.fromEntries(cart.items.map((i: { productId: string; quantity: number; unitPriceJmd: number }) => [i.productId, i]));
    expect(byProduct[a.id].quantity).toBe(5); // 2 + (2+2) = 6, capped to stock 5
    expect(byProduct[b.id].quantity).toBe(2); // 9 capped to stock 2
    expect(byProduct[a.id].unitPriceJmd).toBe(400); // current server price
    expect(byProduct[dead.id]).toBeUndefined();
    expect(adjustments.map((x: { productId: string; reason: string }) => [x.productId, x.reason]).sort()).toEqual(
      [
        [a.id, 'STOCK_LIMIT'],
        [b.id, 'STOCK_LIMIT'],
        [dead.id, 'UNAVAILABLE'],
      ].sort(),
    );
    // client-supplied prices are rejected by the strict schema (CART-09)
    expect((await api.post('/cart/merge').send({ items: [{ productId: a.id, quantity: 1, priceJmd: 1 }] })).status).toBe(422);
  });
});
