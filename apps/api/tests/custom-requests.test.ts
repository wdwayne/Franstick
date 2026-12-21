import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { acceptedQuote, agent, buildHarness, jpeg, loggedInAdmin, loggedInCustomer, png, resetDb } from './helpers';
import type { Harness } from './helpers';

let h: Harness;
beforeAll(() => {
  h = buildHarness();
});
afterAll(() => h.close());
beforeEach(() => resetDb(h));

const DAY = 86_400_000;
const submit = async (api: Awaited<ReturnType<typeof loggedInCustomer>>['api'], files: [Buffer, string][] = []) => {
  let r = api.post('/custom-requests').field('description', 'A hummingbird holding a hibiscus flower, 3 inch');
  for (const [buf, name] of files) r = r.attach('images', buf, name);
  return r;
};

describe('submission & uploads (CUS-01..03)', () => {
  it('accepts up to 3 PNG/JPG images and stores them privately', async () => {
    const { api } = await loggedInCustomer(h);
    const res = await submit(api, [
      [await png(), 'a.png'],
      [await jpeg(), 'b.jpg'],
      [await png('#00f'), 'c.jpeg'],
    ]);
    expect(res.status).toBe(201);
    expect(res.body.data.request).toMatchObject({ status: 'SUBMITTED' });
    expect(res.body.data.request.images).toHaveLength(3);
    const keys = (await h.ctx.prisma.customRequestImage.findMany()).map((i) => i.storageKey);
    expect(keys.every((k) => k.startsWith('private/'))).toBe(true);
    expect(res.body.data.request.images[0].url).toMatch(/^\/api\/v1\/custom-requests\//); // authorised route, never a public URL
  });

  it('rejects a 4th image, oversize files, fake extensions, wrong formats and corrupt images (CUS-02)', async () => {
    const { api } = await loggedInCustomer(h);
    const p = await png();
    expect(
      (
        await submit(api, [
          [p, '1.png'],
          [p, '2.png'],
          [p, '3.png'],
          [p, '4.png'],
        ])
      ).status,
    ).toBe(422);
    expect((await submit(api, [[Buffer.alloc(10 * 1024 * 1024 + 1, 1), 'huge.png']])).status).toBe(422);
    expect((await submit(api, [[Buffer.from('<?php echo 1; ?>'), 'shell.png']])).status).toBe(422); // extension lies
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    expect((await submit(api, [[gif, 'x.png']])).status).toBe(422); // real GIF renamed
    expect((await submit(api, [[p.subarray(0, 40), 'truncated.png']])).status).toBe(422); // valid header, corrupt body
    expect(await h.ctx.prisma.customRequest.count()).toBe(0); // nothing half-created
  });

  it('validates the description and requires a verified customer', async () => {
    const { api } = await loggedInCustomer(h);
    expect((await api.post('/custom-requests').field('description', 'too short')).status).toBe(422);
    expect((await agent(h).post('/custom-requests').field('description', 'A long enough description here')).status).toBe(401);
    const admin = await loggedInAdmin(h);
    expect((await admin.api.post('/custom-requests').field('description', 'Admins are not customers ok')).status).toBe(403);
  });

  it('AT-16: private images are served only to the owner and admins; no public path exists', async () => {
    const owner = await loggedInCustomer(h);
    const other = await loggedInCustomer(h);
    const admin = await loggedInAdmin(h);
    const created = (await submit(owner.api, [[await png(), 'a.png']])).body.data.request;
    const url = created.images[0].url.replace('/api/v1', '');
    const ok = await owner.api.get(url);
    expect(ok.status).toBe(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.headers['cache-control']).toContain('no-store');
    expect((await admin.api.get(url)).status).toBe(200);
    expect((await other.api.get(url)).status).toBe(404);
    expect((await agent(h).get(url)).status).toBe(401);
    expect((await other.api.get(`/custom-requests/${created.id}`)).status).toBe(404);
    const key = (await h.ctx.prisma.customRequestImage.findFirstOrThrow()).storageKey;
    expect((await request(h.app).get(`/api/v1/media/${key}`)).status).toBe(404); // private dir is never mounted
    expect((await request(h.app).get(`/api/v1/media/${key.replace('private/', '../private/')}`)).status).toBe(404);
  });

  it('re-encodes uploads, stripping EXIF metadata', async () => {
    const { api } = await loggedInCustomer(h);
    const sharp = (await import('sharp')).default;
    const withExif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#abc' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'SECRET-LOCATION-TAG' } })
      .toBuffer();
    expect(withExif.includes(Buffer.from('SECRET-LOCATION-TAG'))).toBe(true);
    await submit(api, [[withExif, 'photo.jpg']]);
    const key = (await h.ctx.prisma.customRequestImage.findFirstOrThrow()).storageKey;
    expect((await h.ctx.storage.readPrivate(key)).includes(Buffer.from('SECRET-LOCATION-TAG'))).toBe(false);
  });
});

describe('quote lifecycle (CUS-05..17, BR-06)', () => {
  const setup = async () => {
    const admin = await loggedInAdmin(h);
    const cust = await loggedInCustomer(h);
    const reqId = (await submit(cust.api, [[await png(), 'a.png']])).body.data.request.id as string;
    return { admin, cust, reqId };
  };
  const issue = (admin: { api: ReturnType<typeof agent> }, reqId: string, amountJmd: unknown) =>
    admin.api.post(`/admin/custom-requests/${reqId}/quotes`).send({ amountJmd });

  it('requires review first; validates amount; the server - not the client - sets status and expiry', async () => {
    const { admin, reqId } = await setup();
    expect((await issue(admin, reqId, 2000)).status).toBe(409); // still SUBMITTED
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    for (const bad of [0, -5, 10.5, '100']) expect((await issue(admin, reqId, bad)).status).toBe(422); // BR-01
    const extra = await admin.api.post(`/admin/custom-requests/${reqId}/quotes`).send({ amountJmd: 2000, status: 'ACCEPTED', expiresAt: '2099-01-01' });
    expect(extra.status).toBe(422);
    const ok = await issue(admin, reqId, 2000);
    expect(ok.status).toBe(201);
    const q = ok.body.data.quote;
    expect(q.status).toBe('ISSUED');
    expect(new Date(q.expiresAt).getTime() - new Date(q.issuedAt).getTime()).toBe(7 * DAY); // CUS-08
    await h.ctx.mail.drain();
    expect(h.mail.sent.some((m) => m.subject.includes('quote is ready') && m.text.includes('J$2,000'))).toBe(true); // MAIL-07
  });

  it('one active quote per request (BR-06); a quote can be withdrawn and replaced while unaccepted (CUS-07)', async () => {
    const { admin, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const first = (await issue(admin, reqId, 1000)).body.data.quote;
    expect((await issue(admin, reqId, 1200)).body.error.code).toBe('ACTIVE_QUOTE_EXISTS');
    expect((await admin.api.post(`/admin/quotes/${first.id}/withdraw`).send()).body.data.quote.status).toBe('SUPERSEDED');
    expect((await issue(admin, reqId, 1200)).status).toBe(201);
    const detail = (await admin.api.get(`/custom-requests/${reqId}`)).body.data.request;
    expect(detail.quotes.map((q: { status: string }) => q.status).sort()).toEqual(['ISSUED', 'SUPERSEDED']); // history preserved, never overwritten
  });

  it('customer accepts: starts a separate 7-day checkout window and creates NO order (CUS-09/10)', async () => {
    const { admin, cust, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const q = (await issue(admin, reqId, 3000)).body.data.quote;
    h.clock.advance(5 * DAY); // accept late in the validity period
    const acc = (await cust.api.post(`/quotes/${q.id}/accept`).send()).body.data.quote;
    expect(acc.status).toBe('ACCEPTED');
    expect(new Date(acc.acceptedCheckoutExpiresAt).getTime() - new Date(acc.decisionAt).getTime()).toBe(7 * DAY);
    expect(await h.ctx.prisma.order.count()).toBe(0);
    expect((await cust.api.post(`/quotes/${q.id}/accept`).send()).body.error.code).toBe('QUOTE_NOT_ACCEPTABLE'); // can't accept twice
    expect((await cust.api.post(`/quotes/${q.id}/decline`).send()).status).toBe(409);
  });

  it('CUS-08: an unaccepted quote expires after 7 days and can no longer be accepted', async () => {
    const { admin, cust, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const q = (await issue(admin, reqId, 3000)).body.data.quote;
    h.clock.advance(7 * DAY);
    const res = await cust.api.post(`/quotes/${q.id}/accept`).send();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('QUOTE_EXPIRED');
    const view = (await cust.api.get(`/custom-requests/${reqId}`)).body.data.request;
    expect(view.status).toBe('QUOTE_EXPIRED');
    expect(view.quotes[0].status).toBe('EXPIRED');
  });

  it("CUS-13: while an accepted quote's checkout window is open it can be neither replaced nor withdrawn", async () => {
    const { admin, cust, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const q = (await issue(admin, reqId, 3000)).body.data.quote;
    await cust.api.post(`/quotes/${q.id}/accept`).send();
    h.clock.advance(6 * DAY);
    expect((await issue(admin, reqId, 100)).body.error.code).toBe('ACTIVE_QUOTE_EXISTS');
    expect((await admin.api.post(`/admin/quotes/${q.id}/withdraw`).send()).body.error.code).toBe('ACTIVE_QUOTE_EXISTS');
  });

  it('CUS-14: after the checkout window lapses the admin can issue a replacement; the old quote stays in history, unusable', async () => {
    const { admin, cust, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const old = (await issue(admin, reqId, 3000)).body.data.quote;
    await cust.api.post(`/quotes/${old.id}/accept`).send();
    await cust.api.post('/cart/items').send({ quoteId: old.id });
    h.clock.advance(7 * DAY);
    const fresh = await issue(admin, reqId, 3500);
    expect(fresh.status).toBe(201);
    const detail = (await cust.api.get(`/custom-requests/${reqId}`)).body.data.request;
    expect(detail.quotes.find((q: { id: string }) => q.id === old.id).status).toBe('EXPIRED');
    expect(detail.activeQuote.id).toBe(fresh.body.data.quote.id);
    expect((await cust.api.get('/cart')).body.data.cart.items).toHaveLength(0); // dead quote removed from the cart
    expect((await cust.api.post('/cart/items').send({ quoteId: old.id })).body.error.code).toBe('QUOTE_EXPIRED');
  });

  it('CUS-15: declining lets the admin reopen the request and issue a new quote; reject is terminal', async () => {
    const { admin, cust, reqId } = await setup();
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const q = (await issue(admin, reqId, 3000)).body.data.quote;
    expect((await cust.api.post(`/quotes/${q.id}/decline`).send()).body.data.quote.status).toBe('DECLINED');
    expect((await admin.api.get(`/custom-requests/${reqId}`)).body.data.request.status).toBe('QUOTE_DECLINED');
    expect((await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'reopen' })).body.data.request.status).toBe('UNDER_REVIEW');
    expect((await issue(admin, reqId, 2500)).status).toBe(201);
    const r2 = (await submit(cust.api)).body.data.request.id;
    expect((await admin.api.patch(`/admin/custom-requests/${r2}`).send({ action: 'reject' })).body.data.request.status).toBe('REJECTED');
    expect((await admin.api.patch(`/admin/custom-requests/${r2}`).send({ action: 'reopen' })).body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect((await issue(admin, r2, 100)).status).toBe(409);
    await h.ctx.mail.drain();
    expect(h.mail.sent.some((m) => /unable to make/i.test(m.text))).toBe(true); // MAIL-06
  });

  it('only the owner can decide on a quote; customers cannot use admin endpoints (BR-14, ADM-01)', async () => {
    const { admin, cust, reqId } = await setup();
    const stranger = await loggedInCustomer(h);
    await admin.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'start_review' });
    const q = (await issue(admin, reqId, 3000)).body.data.quote;
    expect((await stranger.api.post(`/quotes/${q.id}/accept`).send()).status).toBe(404);
    expect((await stranger.api.get(`/quotes/${q.id}`)).status).toBe(404);
    expect((await cust.api.post(`/admin/custom-requests/${reqId}/quotes`).send({ amountJmd: 1 })).status).toBe(403);
    expect((await cust.api.patch(`/admin/custom-requests/${reqId}`).send({ action: 'reject' })).status).toBe(403);
    expect((await agent(h).get('/admin/custom-requests')).status).toBe(401);
  });

  it('the expiry job persists what read-time evaluation already knows', async () => {
    const { admin, cust } = await setup();
    const { quoteId, reqId } = await acceptedQuote(h, cust, admin);
    h.clock.advance(8 * DAY);
    const { expireQuotesJob } = await import('../src/modules/quotes/quotes.service');
    expect(await expireQuotesJob(h.ctx)).toBe(1);
    expect((await h.ctx.prisma.quote.findUniqueOrThrow({ where: { id: quoteId } })).status).toBe('EXPIRED');
    expect((await h.ctx.prisma.customRequest.findUniqueOrThrow({ where: { id: reqId } })).status).toBe('QUOTE_EXPIRED');
  });
});
