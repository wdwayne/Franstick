import type { Request, RequestHandler } from 'express';
import type { Role } from '../generated/prisma/client';
import type { AppContext } from '../context';
import { AppError, forbidden, unauthenticated } from '../utils/errors';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
  }
}
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  isVerified: boolean;
  isActive: boolean;
}
declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

/** Resolve the session to a *fresh* user row on every request, so role changes and deactivation take effect immediately. */
export const loadUser =
  (ctx: AppContext): RequestHandler =>
  async (req, _res, next) => {
    const id = req.session?.userId;
    if (id) {
      const u = await ctx.prisma.user.findUnique({
        where: { id },
        select: { id: true, name: true, email: true, phone: true, role: true, isVerified: true, isActive: true },
      });
      if (u && u.isActive) req.user = u;
      else await new Promise<void>((r) => req.session.destroy(() => r()));
    }
    next();
  };

export const requireAuth: RequestHandler = (req, _res, next) => (req.user ? next() : next(unauthenticated()));

/** Customer-only routes: authenticated, active, verified, role CUSTOMER (ORD-01). */
export const requireCustomer: RequestHandler = (req, _res, next) => {
  const u = req.user;
  if (!u) return next(unauthenticated());
  if (!u.isActive) return next(new AppError(403, 'ACCOUNT_INACTIVE', 'This account is disabled'));
  if (!u.isVerified) return next(new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address first'));
  if (u.role !== 'CUSTOMER') return next(forbidden('Customer accounts only'));
  next();
};

/** ADM-01: every admin route requires an active administrator session. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  const u = req.user;
  if (!u) return next(unauthenticated());
  if (!u.isActive || u.role !== 'ADMIN') return next(forbidden());
  next();
};

export const actor = (req: Request): AuthUser => {
  if (!req.user) throw unauthenticated();
  return req.user;
};
