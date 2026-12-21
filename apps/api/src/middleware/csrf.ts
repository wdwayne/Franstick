import type { RequestHandler } from 'express';
import type { Env } from '../config/env';
import { AppError } from '../utils/errors';

/**
 * CSRF strategy (documented, TD §6): cookie is SameSite=Lax and every state-changing request must
 *  (a) carry the custom header X-Requested-With - a cross-site form or <img> cannot set it, and a cross-site
 *      fetch that tries must pass a CORS preflight, which only FRONTEND_URL passes; and
 *  (b) if an Origin header is present, it must equal FRONTEND_URL.
 */
export const csrfGuard = (env: Env): RequestHandler => {
  const allowed = new URL(env.FRONTEND_URL).origin;
  return (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin && origin !== allowed) return next(new AppError(403, 'FORBIDDEN', 'Cross-origin request blocked'));
    if (req.get('x-requested-with') !== 'sticker-web') return next(new AppError(403, 'FORBIDDEN', 'Missing CSRF header'));
    next();
  };
};
