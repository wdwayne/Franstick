import type { AppContext } from '../../context';
import type { Db } from '../../db';
import type { EmailTemplate } from '../../generated/prisma/client';
import { AppError, notFound } from '../../utils/errors';
import type { EmailProvider } from './provider';
import { renderEmail, SkipEmail } from './templates';

export interface EnqueueInput {
  template: EmailTemplate;
  recipient: string;
  userId?: string;
  orderId?: string;
  requestId?: string;
  quoteId?: string;
  payload?: Record<string, string | undefined>;
}

const MAX_ATTEMPTS = 5;
const LEASE_MS = 5 * 60_000;
/** Bounded exponential backoff: 1, 2, 4, 8 minutes... capped at 1 hour. */
const backoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 3_600_000);
const scrub = (s: string) =>
  s
    .replace(/(Bearer\s+)\S+/gi, '$1[redacted]')
    .replace(/\bre_[A-Za-z0-9_]{8,}/g, '[redacted]')
    .slice(0, 300);

/**
 * Transactional-outbox style mail: the notification row is written INSIDE the business transaction
 * (so it exists iff the business change committed) and sent AFTER commit. A provider failure marks the
 * row FAILED for retry; it can never roll back an order, quote or account (BR-13, MAIL-09).
 */
export class MailService {
  private inflight = new Set<Promise<void>>();
  constructor(
    private readonly ctx: () => AppContext,
    private readonly provider: EmailProvider,
  ) {}

  async enqueue(db: Db, input: EnqueueInput): Promise<string> {
    const row = await db.emailNotification.create({
      data: {
        template: input.template,
        recipient: input.recipient,
        userId: input.userId,
        orderId: input.orderId,
        requestId: input.requestId,
        quoteId: input.quoteId,
        payload: input.payload ?? {},
      },
      select: { id: true },
    });
    return row.id;
  }

  /** Call after the transaction commits. Fire-and-forget: the HTTP response never waits for the provider. */
  dispatch(...ids: (string | undefined)[]) {
    for (const id of ids) {
      if (!id) continue;
      const p = this.send(id).catch((err) => this.ctx().log.error({ err: (err as Error).message, id }, 'notification dispatch crashed'));
      this.inflight.add(p);
      void p.finally(() => this.inflight.delete(p));
    }
  }

  /** Convenience: enqueue (own mini-transaction) then dispatch. For flows with no surrounding transaction. */
  async enqueueAndDispatch(input: EnqueueInput) {
    this.dispatch(await this.enqueue(this.ctx().prisma, input));
  }

  /** Tests: wait for every in-flight send to settle. */
  async drain() {
    while (this.inflight.size) await Promise.all([...this.inflight]);
  }

  async send(id: string): Promise<void> {
    const { prisma, clock, log } = this.ctx();
    const now = clock.now();
    // Claim with a lease so two workers (or the sweep and a manual retry) can never send the same row at once.
    const claimed = await prisma.emailNotification.updateMany({
      where: { id, status: { in: ['PENDING', 'FAILED'] }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      data: { attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
    });
    if (claimed.count === 0) return;
    const n = await prisma.emailNotification.findUniqueOrThrow({ where: { id } });
    try {
      const rendered = await renderEmail(this.ctx(), n);
      const res = await this.provider.send({ to: n.recipient, ...rendered, idempotencyKey: n.id });
      await prisma.emailNotification.update({
        where: { id },
        data: { status: 'SENT', sentAt: clock.now(), providerMessageId: res.messageId ?? null, lastError: null, nextAttemptAt: null },
      });
    } catch (e) {
      if (e instanceof SkipEmail) {
        await prisma.emailNotification.update({ where: { id }, data: { status: 'SKIPPED', lastError: e.message, nextAttemptAt: null } });
        return;
      }
      const msg = scrub((e as Error).message ?? 'unknown error');
      log.warn({ id, template: n.template, attempts: n.attempts, error: msg }, 'email send failed');
      await prisma.emailNotification.update({
        where: { id },
        data: { status: 'FAILED', lastError: msg, nextAttemptAt: n.attempts >= MAX_ATTEMPTS ? null : new Date(clock.now().getTime() + backoffMs(n.attempts)) },
      });
    }
  }

  /** Background sweep: retries due FAILED rows and PENDING rows orphaned by a crash. */
  async sweep(limit = 25) {
    const { prisma, clock } = this.ctx();
    const now = clock.now();
    const due = await prisma.emailNotification.findMany({
      where: {
        status: { in: ['PENDING', 'FAILED'] },
        attempts: { lt: MAX_ATTEMPTS },
        OR: [{ nextAttemptAt: { lte: now } }, { nextAttemptAt: null, createdAt: { lte: new Date(now.getTime() - 60_000) } }],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    for (const d of due) await this.send(d.id);
    return due.length;
  }

  /** ADM-10: admin retries a FAILED notification immediately, regardless of the automatic attempt cap. */
  async retry(id: string) {
    const { prisma } = this.ctx();
    const n = await prisma.emailNotification.findUnique({ where: { id } });
    if (!n) throw notFound('Notification');
    if (n.status !== 'FAILED') throw new AppError(409, 'CONFLICT', 'Only failed notifications can be retried');
    await prisma.emailNotification.update({ where: { id }, data: { nextAttemptAt: null } });
    await this.send(id);
    return prisma.emailNotification.findUniqueOrThrow({ where: { id } });
  }
}
