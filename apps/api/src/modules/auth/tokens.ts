import { RESET_TOKEN_MINUTES, VERIFICATION_TOKEN_HOURS } from '@sticker/shared';
import type { AppContext } from '../../context';
import { generateToken, hashToken } from '../../utils/tokens';

const addMs = (d: Date, ms: number) => new Date(d.getTime() + ms);

/** AUTH-05/07: issuing a new verification token invalidates every earlier unused one. Returns the RAW token (never stored). */
export async function issueVerificationToken(ctx: AppContext, userId: string, newEmail?: string | null) {
  const raw = generateToken();
  await ctx.prisma.$transaction([
    ctx.prisma.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } }),
    ctx.prisma.emailVerificationToken.create({
      data: { userId, newEmail: newEmail ?? null, tokenHash: hashToken(raw), expiresAt: addMs(ctx.clock.now(), VERIFICATION_TOKEN_HOURS * 3_600_000) },
    }),
  ]);
  return raw;
}

/** AUTH-10: single-use, one hour. A new request replaces any outstanding one. */
export async function issueResetToken(ctx: AppContext, userId: string) {
  const raw = generateToken();
  await ctx.prisma.$transaction([
    ctx.prisma.passwordResetToken.deleteMany({ where: { userId, usedAt: null } }),
    ctx.prisma.passwordResetToken.create({ data: { userId, tokenHash: hashToken(raw), expiresAt: addMs(ctx.clock.now(), RESET_TOKEN_MINUTES * 60_000) } }),
  ]);
  return raw;
}
