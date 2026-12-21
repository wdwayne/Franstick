import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4000),
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    FRONTEND_URL: z.url(),
    API_BASE_URL: z.url().optional(),
    EMAIL_PROVIDER: z.enum(['resend', 'file', 'memory']).default('file'),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('Sticker Shop <no-reply@example.com>'),
    IMAGE_PROVIDER: z.enum(['cloudinary', 'local']).default('local'),
    CLOUDINARY_CLOUD_NAME: z.string().optional(),
    CLOUDINARY_API_KEY: z.string().optional(),
    CLOUDINARY_API_SECRET: z.string().optional(),
    INITIAL_ADMIN_EMAIL: z.string().optional(), // bootstrap only; there is deliberately no password variable
    ADMIN_NOTIFY_EMAIL: z.string().optional(), // optional internal notification target (MAIL-08)
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    RATE_LIMIT_DISABLED: bool.default(false),
    OUTBOX_DIR: z.string().default('.outbox'),
    UPLOAD_DIR: z.string().default('.uploads'),
    EMAIL_WORKER_INTERVAL_MS: z.coerce.number().int().default(30_000),
  })
  .superRefine((v, ctx) => {
    const need = (cond: boolean, path: string, msg: string) => cond && ctx.addIssue({ code: 'custom', path: [path], message: msg });
    need(v.EMAIL_PROVIDER === 'resend' && !v.RESEND_API_KEY, 'RESEND_API_KEY', 'required when EMAIL_PROVIDER=resend');
    need(
      v.IMAGE_PROVIDER === 'cloudinary' && !(v.CLOUDINARY_CLOUD_NAME && v.CLOUDINARY_API_KEY && v.CLOUDINARY_API_SECRET),
      'CLOUDINARY_CLOUD_NAME',
      'Cloudinary credentials required when IMAGE_PROVIDER=cloudinary',
    );
    // Refuse to boot a production instance with dev-only adapters (ephemeral disks, emails written to files).
    need(v.NODE_ENV === 'production' && v.EMAIL_PROVIDER !== 'resend', 'EMAIL_PROVIDER', 'must be "resend" in production');
    need(v.NODE_ENV === 'production' && v.IMAGE_PROVIDER !== 'cloudinary', 'IMAGE_PROVIDER', 'must be "cloudinary" in production');
  });

export type Env = z.infer<typeof schema>;

/** Validate required environment variables at startup (TD §10.2). Fails fast with a readable message. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
