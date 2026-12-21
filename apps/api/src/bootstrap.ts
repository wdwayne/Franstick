import type { Env } from './config/env';
import { createLogger } from './config/logger';
import type { AppContext } from './context';
import { createPrisma } from './db';
import { MailService } from './modules/notifications/mail.service';
import { createEmailProvider } from './modules/notifications/provider';
import type { EmailProvider } from './modules/notifications/provider';
import { createStorage } from './storage';
import type { ImageStorage } from './storage/types';
import { Clock } from './utils/clock';

/** Wire the object graph once. Tests pass overrides (memory mail, temp-dir storage, controllable clock). */
export function createContext(env: Env, overrides: { email?: EmailProvider; storage?: ImageStorage; clock?: Clock } = {}): AppContext {
  const log = createLogger(env.LOG_LEVEL);
  const ctx = {
    env,
    log,
    prisma: createPrisma(env.DATABASE_URL),
    clock: overrides.clock ?? new Clock(),
    storage: overrides.storage ?? createStorage(env),
  } as AppContext;
  ctx.mail = new MailService(() => ctx, overrides.email ?? createEmailProvider(env, log));
  return ctx;
}
