import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { loadEnv } from '../config/env';
import { createContext } from '../bootstrap';
import { issueResetToken } from '../modules/auth/tokens';
import { hashPassword } from '../utils/password';
import { normalizeEmail } from '@sticker/shared';

/**
 * One-time first-administrator bootstrap (SEP-FS-001 §9). There is NO password in config or code.
 * It creates (or re-uses) the INITIAL_ADMIN_EMAIL account as a verified ADMIN with an unusable random password,
 * then prints a single-use "set your password" link (valid 1 hour) to the operator's terminal.
 *   npm run admin:bootstrap -- --name "Jane Doe" --phone "+18765550100"
 * Refuses to run if a *different* administrator already exists (use the in-app invitation flow instead).
 */
const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

const env = loadEnv();
const ctx = createContext(env);
try {
  if (!env.INITIAL_ADMIN_EMAIL) throw new Error('Set INITIAL_ADMIN_EMAIL in the environment first.');
  const email = normalizeEmail(env.INITIAL_ADMIN_EMAIL);
  const admins = await ctx.prisma.user.findMany({ where: { role: 'ADMIN' }, select: { email: true } });
  if (admins.some((a) => a.email !== email)) throw new Error('An administrator already exists. Ask them to invite you from Admin > Invitations.');

  let user = await ctx.prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await ctx.prisma.user.create({
      data: {
        email,
        name: arg('name') ?? 'Administrator',
        phone: arg('phone') ?? '0000000',
        role: 'ADMIN',
        isVerified: true,
        passwordHash: await hashPassword(randomBytes(32).toString('hex')),
      },
    });
    console.log(`Created administrator account for ${email}`);
  } else if (user.role !== 'ADMIN') {
    user = await ctx.prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN', isVerified: true } });
    console.log(`Promoted existing account ${email} to administrator`);
  }
  const token = await issueResetToken(ctx, user.id);
  console.log(`\nSet your password (single use, expires in 1 hour):\n  ${env.FRONTEND_URL.replace(/\/$/, '')}/reset-password?token=${token}\n`);
} catch (e) {
  console.error(`Bootstrap failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await ctx.prisma.$disconnect();
}
