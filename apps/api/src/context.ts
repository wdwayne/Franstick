import type { Env } from './config/env';
import type { Logger } from './config/logger';
import type { PrismaClient } from './db';
import type { MailService } from './modules/notifications/mail.service';
import type { ImageStorage } from './storage/types';
import type { Clock } from './utils/clock';

/** Everything a service needs, passed explicitly (no hidden globals) so tests can swap any piece. */
export interface AppContext {
  env: Env;
  prisma: PrismaClient;
  clock: Clock;
  storage: ImageStorage;
  mail: MailService;
  log: Logger;
}
