import 'dotenv/config';
import { loadEnv } from './config/env';
import { buildApp } from './app';
import { createContext } from './bootstrap';
import { expireQuotesJob } from './modules/quotes/quotes.service';
import { runStorageCleanup } from './utils/storageCleanup';

const env = loadEnv(); // fails fast, listing every missing/invalid variable
const ctx = createContext(env);
const { app, close } = buildApp(ctx);

const server = app.listen(env.PORT, () => ctx.log.info({ port: env.PORT, env: env.NODE_ENV }, 'API listening'));

// Background maintenance. Correctness never depends on it (expiry is evaluated at action time) - it just tidies and retries.
const timer = setInterval(async () => {
  try {
    await ctx.mail.sweep();
    await expireQuotesJob(ctx);
    await runStorageCleanup(ctx);
  } catch (e) {
    ctx.log.error({ err: (e as Error).message }, 'background worker error');
  }
}, env.EMAIL_WORKER_INTERVAL_MS);
timer.unref();

const shutdown = (sig: string) => {
  ctx.log.info({ sig }, 'shutting down');
  clearInterval(timer);
  server.close(async () => {
    await ctx.mail.drain();
    await close();
    await ctx.prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
