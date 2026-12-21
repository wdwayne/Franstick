import type { UserDto } from '@sticker/shared';
import type { AppContext } from '../../context';
import { Prisma } from '../../db';
import { AppError } from '../../utils/errors';
import { assertAcceptablePassword, dummyVerify, hashPassword, verifyPassword } from '../../utils/password';
import { hashToken } from '../../utils/tokens';
import { destroyUserSessions } from './session';

export const GENERIC_REGISTER = { message: 'If this email can be registered, a verification link is on its way. Please check your inbox.' };
export const GENERIC_RESEND = { message: 'If that account exists and is not yet verified, we have sent a new verification link.' };
export const GENERIC_FORGOT = { message: 'If an account exists for that email, a password reset link is on its way.' };

export async function toUserDto(
  ctx: AppContext,
  u: { id: string; name: string; email: string; phone: string; role: 'CUSTOMER' | 'ADMIN'; isVerified: boolean },
): Promise<UserDto> {
  const pending = await ctx.prisma.emailVerificationToken.findFirst({
    where: { userId: u.id, usedAt: null, newEmail: { not: null }, expiresAt: { gt: ctx.clock.now() } },
    orderBy: { createdAt: 'desc' },
    select: { newEmail: true },
  });
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, isVerified: u.isVerified, pendingEmail: pending?.newEmail ?? null };
}

/**
 * AUTH-01..03. The response is identical whether or not the address is already registered, so the endpoint
 * cannot be used to discover who has an account. (An existing UNVERIFIED account just gets a fresh link.)
 */
export async function register(ctx: AppContext, input: { name: string; email: string; phone: string; password: string }) {
  assertAcceptablePassword(input.password, input);
  const existing = await ctx.prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    if (!existing.isVerified && existing.isActive) {
      await ctx.mail.enqueueAndDispatch({ template: 'VERIFY_EMAIL', recipient: existing.email, userId: existing.id, payload: { userId: existing.id } });
    }
    return GENERIC_REGISTER;
  }
  const passwordHash = await hashPassword(input.password);
  try {
    const notificationId = await ctx.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { name: input.name, email: input.email, phone: input.phone, passwordHash } });
      return ctx.mail.enqueue(tx, { template: 'VERIFY_EMAIL', recipient: user.email, userId: user.id, payload: { userId: user.id } });
    });
    ctx.mail.dispatch(notificationId);
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // lost a race to another signup: same generic answer
  }
  return GENERIC_REGISTER;
}

const tokenInvalid = () => new AppError(422, 'TOKEN_INVALID', 'This link is no longer valid. Please request a new one.');
const tokenExpired = () => new AppError(422, 'TOKEN_EXPIRED', 'This link has expired. Please request a new one.');

export async function verifyEmail(ctx: AppContext, rawToken: string): Promise<{ status: 'VERIFIED' | 'ALREADY_VERIFIED' }> {
  const row = await ctx.prisma.emailVerificationToken.findUnique({ where: { tokenHash: hashToken(rawToken) }, include: { user: true } });
  if (!row) throw tokenInvalid(); // unknown, or replaced by a newer token (AUTH-05)
  if (row.usedAt) {
    if (row.user.isVerified) return { status: 'ALREADY_VERIFIED' }; // AUTH-06
    throw tokenInvalid();
  }
  if (row.expiresAt <= ctx.clock.now()) throw tokenExpired();
  await ctx.prisma.$transaction(async (tx) => {
    const used = await tx.emailVerificationToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: ctx.clock.now() } });
    if (used.count !== 1) throw tokenInvalid(); // lost a double-click race: single use is enforced by the UPDATE itself
    if (row.newEmail) {
      const taken = await tx.user.findUnique({ where: { email: row.newEmail } });
      if (taken && taken.id !== row.userId) throw new AppError(409, 'EMAIL_IN_USE', 'That email address is already in use');
      await tx.user.update({ where: { id: row.userId }, data: { email: row.newEmail, isVerified: true } });
    } else {
      await tx.user.update({ where: { id: row.userId }, data: { isVerified: true } });
    }
  });
  return { status: 'VERIFIED' };
}

export async function resendVerification(ctx: AppContext, email: string) {
  const u = await ctx.prisma.user.findUnique({ where: { email } });
  if (u && u.isActive && !u.isVerified) {
    await ctx.mail.enqueueAndDispatch({ template: 'VERIFY_EMAIL', recipient: u.email, userId: u.id, payload: { userId: u.id } });
  }
  return GENERIC_RESEND;
}

/** AUTH-04/13. Credential errors are checked first so unverified/inactive status is never revealed without the password. */
export async function authenticate(ctx: AppContext, email: string, password: string) {
  const user = await ctx.prisma.user.findUnique({ where: { email } });
  if (!user) {
    await dummyVerify(password);
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  }
  if (!(await verifyPassword(user.passwordHash, password))) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  if (!user.isActive) throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account is disabled');
  if (!user.isVerified)
    throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address before signing in. You can request a new link.', { email: user.email });
  return user;
}

export async function forgotPassword(ctx: AppContext, email: string) {
  const u = await ctx.prisma.user.findUnique({ where: { email } });
  if (u && u.isActive) await ctx.mail.enqueueAndDispatch({ template: 'PASSWORD_RESET', recipient: u.email, userId: u.id, payload: { userId: u.id } });
  return GENERIC_FORGOT; // AT-03: same answer for unknown emails
}

export async function resetPassword(ctx: AppContext, rawToken: string, password: string) {
  const row = await ctx.prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(rawToken) }, include: { user: true } });
  if (!row || row.usedAt) throw tokenInvalid();
  if (row.expiresAt <= ctx.clock.now()) throw tokenExpired();
  if (!row.user.isActive) throw tokenInvalid();
  assertAcceptablePassword(password, row.user);
  const passwordHash = await hashPassword(password);
  await ctx.prisma.$transaction(async (tx) => {
    const used = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: ctx.clock.now() } });
    if (used.count !== 1) throw tokenInvalid();
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash } });
    await tx.passwordResetToken.deleteMany({ where: { userId: row.userId, usedAt: null } });
  });
  await destroyUserSessions(ctx, row.userId); // AUTH-14
}
