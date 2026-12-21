import { rateLimit } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import type { Env } from '../config/env';
import { AppError } from '../utils/errors';

const make = (windowMs: number, limit: number): RequestHandler =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a while and try again.')),
  });
const off: RequestHandler = (_req, _res, next) => next();

/** TD §6: login, registration, verification resend, password reset and invitation acceptance are rate limited. */
export function createLimiters(env: Env, overrides: { enabled?: boolean } = {}) {
  const enabled = overrides.enabled ?? !env.RATE_LIMIT_DISABLED;
  const m = (w: number, l: number) => (enabled ? make(w, l) : off);
  const HOUR = 3_600_000;
  return {
    login: m(15 * 60_000, 10),
    register: m(HOUR, 10),
    resend: m(HOUR, 5),
    forgot: m(HOUR, 5),
    reset: m(HOUR, 10),
    verify: m(HOUR, 30),
    invitation: m(HOUR, 10),
    general: m(60_000, 600),
  };
}
export type Limiters = ReturnType<typeof createLimiters>;
