import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Env } from '../../config/env';
import type { Logger } from '../../config/logger';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
}
export interface EmailProvider {
  send(msg: OutgoingEmail): Promise<{ messageId?: string }>;
}

/** Production adapter. Resend's Idempotency-Key header lets retries avoid duplicate sends. */
export class ResendProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}
  async send(m: OutgoingEmail) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.idempotencyKey },
      body: JSON.stringify({ from: this.from, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend responded ${res.status}`); // body deliberately not echoed
    const json = (await res.json()) as { id?: string };
    return { messageId: json.id };
  }
}

/** Dev adapter: writes each email to OUTBOX_DIR so you can open verification/reset links without a mail account. */
export class FileProvider implements EmailProvider {
  constructor(
    private readonly dir: string,
    private readonly log: Logger,
  ) {}
  async send(m: OutgoingEmail) {
    await mkdir(this.dir, { recursive: true });
    const name = `${Date.now()}-${randomUUID().slice(0, 8)}.json`;
    await writeFile(path.join(this.dir, name), JSON.stringify({ ...m, createdAt: new Date().toISOString() }, null, 2));
    this.log.info({ to: m.to, subject: m.subject, file: name }, 'email written to outbox');
    return { messageId: name };
  }
}

/** Test adapter: captures messages and can be told to fail (AT-13). */
export class MemoryProvider implements EmailProvider {
  sent: OutgoingEmail[] = [];
  failing = false;
  async send(m: OutgoingEmail) {
    if (this.failing) throw new Error('Simulated provider outage');
    this.sent.push(m);
    return { messageId: `mem-${this.sent.length}` };
  }
  last(to?: string) {
    return [...this.sent].reverse().find((m) => !to || m.to === to);
  }
  /** Extract the first link containing `?token=` from the most recent message. */
  tokenFrom(to: string) {
    const m = this.last(to);
    const match = m?.text.match(/token=([A-Za-z0-9_-]+)/);
    return match?.[1];
  }
  reset() {
    this.sent = [];
    this.failing = false;
  }
}

export function createEmailProvider(env: Env, log: Logger): EmailProvider {
  if (env.EMAIL_PROVIDER === 'resend') return new ResendProvider(env.RESEND_API_KEY!, env.EMAIL_FROM);
  if (env.EMAIL_PROVIDER === 'memory') return new MemoryProvider();
  return new FileProvider(env.OUTBOX_DIR, log);
}
