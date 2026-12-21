# Franstick

A full-stack e-commerce platform for a Jamaican sticker business: a catalogue with stock control, guest and account carts, **custom-sticker requests with fixed-price quotes**, cash-on-delivery checkout, order fulfilment, transactional email and an admin console. Built from *SEP-FS-001 (Functional Specification)* and *SEP-TD-001 (Technical Design)*.

| Layer | Tech |
|---|---|
| Web | React 19, TypeScript, Vite, Tailwind CSS 4, React Router 7, TanStack Query |
| API | Node 22, Express 5, TypeScript, Zod, Prisma 7 (pg driver adapter) |
| Data | PostgreSQL 16 (also the session store) |
| Auth | Server-side sessions (HttpOnly cookie), Argon2id |
| Email / images | Resend / Cloudinary behind interfaces; file + local-disk adapters for development |
| Tests | Vitest + Supertest (real PostgreSQL), Playwright |

```
apps/api         Express API (modules/: auth users catalogue cart custom-requests quotes orders inventory admin notifications)
apps/web         React SPA (pages/, pages/admin/, lib/)
packages/shared  Zod schemas, DTO types, order/quote state rules - imported by BOTH apps
e2e              Playwright journeys
docs             WALKTHROUGH.md (start here), ASSUMPTIONS.md, DEPLOYMENT.md
```

## Quick start

Requires Node >= 20.19 and PostgreSQL 16.

```bash
npm install                                   # also runs `prisma generate`
cp apps/api/.env.example apps/api/.env        # edit DATABASE_URL / SESSION_SECRET
createdb sticker_dev                          # or any database matching DATABASE_URL
npm run db:migrate                            # applies prisma/migrations
npm run db:seed                               # delivery locations (idempotent, safe in production)
npm run db:seed:demo -w @sticker/api          # OPTIONAL demo catalogue with generated images (dev only)
npm run admin:bootstrap -- --name "Your Name" --phone "+1876..."   # prints a one-time "set your password" link
npm run dev                                   # API :4000, web :5173 (Vite proxies /api)
```

In development emails are written to `apps/api/.outbox/*.json` - open the newest file to find verification / reset links.

## Quality gates

```bash
npm run typecheck     # all three packages
npm run lint
npm test              # 14 shared unit tests + 80 API integration tests (needs PostgreSQL; TEST_DATABASE_URL optional)
npm run build         # production web bundle
node e2e/prepare.mjs && npm run test:e2e   # 7 browser journeys (needs a database named sticker_e2e)
```
