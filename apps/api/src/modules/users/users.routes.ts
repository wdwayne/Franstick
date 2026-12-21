import { Router } from 'express';
import { changePasswordSchema, deleteAccountSchema, updateProfileSchema } from '@sticker/shared';
import type { AppContext } from '../../context';
import { actor, requireAuth } from '../../middleware/auth';
import { AppError } from '../../utils/errors';
import { assertAcceptablePassword, hashPassword, verifyPassword } from '../../utils/password';
import { deleteStorageObjects } from '../../utils/storageCleanup';
import { toUserDto } from '../auth/auth.service';
import { destroyUserSessions, endSession, startSession } from '../auth/session';

export function usersRoutes(ctx: AppContext) {
  const r = Router();
  r.use(requireAuth);

  // AUTH-11: name/phone update immediately; a new email only takes effect once the NEW address is verified.
  r.patch('/me', async (req, res) => {
    const me = actor(req);
    const body = updateProfileSchema.parse(req.body);
    if (body.email && body.email !== me.email) {
      const taken = await ctx.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
      if (taken) throw new AppError(409, 'EMAIL_IN_USE', 'That email address is already in use');
      await ctx.mail.enqueueAndDispatch({ template: 'VERIFY_EMAIL', recipient: body.email, userId: me.id, payload: { userId: me.id, newEmail: body.email } });
    }
    const updated = await ctx.prisma.user.update({ where: { id: me.id }, data: { name: body.name, phone: body.phone } });
    const dto = await toUserDto(ctx, updated);
    // The verification token is minted when the email is sent (async), so report the pending address from the request itself.
    if (body.email && body.email !== me.email) dto.pendingEmail = body.email;
    res.json({ success: true, data: { user: dto } });
  });

  r.patch('/me/password', async (req, res) => {
    const me = actor(req);
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await verifyPassword(user.passwordHash, currentPassword))) throw new AppError(403, 'INVALID_CREDENTIALS', 'Your current password is incorrect');
    assertAcceptablePassword(newPassword, user);
    await ctx.prisma.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(newPassword) } });
    await destroyUserSessions(ctx, me.id); // AUTH-14
    await startSession(req, me.id); // keep *this* browser signed in on a brand-new session
    res.json({ success: true, data: { message: 'Password updated. Other devices have been signed out.' } });
  });

  // AUTH-12: deactivate + anonymise; order history is preserved.
  r.delete('/me', async (req, res) => {
    const me = actor(req);
    const { password } = deleteAccountSchema.parse(req.body);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await verifyPassword(user.passwordHash, password))) throw new AppError(403, 'INVALID_CREDENTIALS', 'Your password is incorrect');
    const open = await ctx.prisma.order.count({ where: { userId: me.id, status: { in: ['PROCESSING', 'PREPARING', 'DISPATCHED'] } } });
    if (open > 0)
      throw new AppError(
        409,
        'ACCOUNT_HAS_ACTIVE_ORDERS',
        'You still have orders in progress. Cancel them or wait until they are delivered before deleting your account.',
      );

    const keys = await ctx.prisma.$transaction(async (tx) => {
      const images = await tx.customRequestImage.findMany({ where: { request: { userId: me.id } }, select: { storageKey: true } });
      await tx.customRequestImage.deleteMany({ where: { request: { userId: me.id } } });
      await tx.customRequest.updateMany({ where: { userId: me.id }, data: { description: '[removed at customer request]' } });
      await tx.quote.updateMany({ where: { request: { userId: me.id }, status: { in: ['ISSUED', 'ACCEPTED'] } }, data: { status: 'SUPERSEDED' } });
      await tx.cart.deleteMany({ where: { userId: me.id } });
      await tx.emailVerificationToken.deleteMany({ where: { userId: me.id } });
      await tx.passwordResetToken.deleteMany({ where: { userId: me.id } });
      await tx.emailNotification.updateMany({ where: { userId: me.id }, data: { recipient: '[deleted]', status: 'SKIPPED', nextAttemptAt: null } });
      await tx.user.update({
        where: { id: me.id },
        data: {
          name: 'Deleted customer',
          email: `deleted+${me.id}@example.invalid`,
          phone: '',
          passwordHash: '!',
          isActive: false,
          isVerified: false,
          deletedAt: ctx.clock.now(),
        },
      });
      return images.map((i) => i.storageKey);
    });
    await destroyUserSessions(ctx, me.id);
    await endSession(req, res);
    await deleteStorageObjects(ctx, keys);
    res.json({ success: true, data: { message: 'Your account has been deleted.' } });
  });
  return r;
}
