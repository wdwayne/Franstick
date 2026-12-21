import connectPgSimple from 'connect-pg-simple';
import cors from 'cors';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { Pool } from 'pg';
import type { AppContext } from './context';
import { loadUser, requireAdmin } from './middleware/auth';
import { csrfGuard } from './middleware/csrf';
import { errorHandler, notFoundHandler } from './middleware/errors';
import { createLimiters } from './middleware/rateLimit';
import type { Limiters } from './middleware/rateLimit';
import { adminPublicRoutes, adminRoutes } from './modules/admin/admin.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { adminCatalogueRoutes } from './modules/catalogue/admin-catalogue.routes';
import { catalogueRoutes } from './modules/catalogue/catalogue.routes';
import { cartRoutes } from './modules/cart/cart.routes';
import { adminRequestsRoutes, customRequestsRoutes } from './modules/custom-requests/requests.routes';
import { adminOrdersRoutes, ordersRoutes } from './modules/orders/orders.routes';
import { quotesRoutes } from './modules/quotes/quotes.routes';
import { usersRoutes } from './modules/users/users.routes';
import { LocalDiskStorage } from './storage';

export function buildApp(ctx: AppContext, opts: { limiters?: Limiters } = {}) {
  const { env } = ctx;
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY); // needed so Secure cookies + rate limits work behind Render/Vercel

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, hsts: env.NODE_ENV === 'production' }));
  app.use(cors({ origin: env.FRONTEND_URL, credentials: true })); // narrow CORS: only the deployed frontend
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () =>
      ctx.log.info(
        { method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Date.now() - start, userId: req.user?.id },
        'request',
      ),
    );
    next();
  });

  // Operational probes (no session, no auth).
  app.get('/health', (_req, res) => res.json({ success: true, data: { status: 'ok' } }));
  app.get('/ready', async (_req, res) => {
    try {
      await ctx.prisma.$queryRaw`SELECT 1`;
      res.json({ success: true, data: { status: 'ready' } });
    } catch {
      res.status(503).json({ success: false, error: { code: 'NOT_READY', message: 'Database unavailable' } });
    }
  });

  // Public catalogue images (local adapter only; Cloudinary serves its own). The private dir is never mounted.
  if (ctx.storage instanceof LocalDiskStorage) {
    app.use(
      '/api/v1/media',
      express.static(ctx.storage.publicDir, {
        index: false,
        maxAge: '7d',
        immutable: true,
        setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
      }),
    );
  }

  app.use(express.json({ limit: '100kb' }));

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 4 });
  const PgStore = connectPgSimple(session);
  app.use(
    session({
      name: 'sid',
      secret: env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      proxy: env.TRUST_PROXY > 0,
      store: new PgStore({ pool, tableName: 'session', createTableIfMissing: false, pruneSessionInterval: env.NODE_ENV === 'test' ? false : 900 }),
      cookie: { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax', maxAge: 7 * 24 * 3_600_000 },
    }),
  );
  app.use(loadUser(ctx));
  app.use(csrfGuard(env));

  const limits = opts.limiters ?? createLimiters(env);
  const api = express.Router();
  api.use(limits.general);
  api.use('/auth', authRoutes(ctx, limits));
  api.use('/users', usersRoutes(ctx));
  api.use('/', catalogueRoutes(ctx)); // /products /categories /delivery-locations
  api.use('/cart', cartRoutes(ctx));
  api.use('/custom-requests', customRequestsRoutes(ctx));
  api.use('/quotes', quotesRoutes(ctx));
  api.use('/orders', ordersRoutes(ctx));
  api.use('/admin', adminPublicRoutes(ctx, limits)); // invitation token exchange: public by design
  api.use('/admin', requireAdmin, adminRoutes(ctx), adminCatalogueRoutes(ctx), adminOrdersRoutes(ctx), adminRequestsRoutes(ctx));
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler(ctx.log));
  return { app, close: () => pool.end() };
}
