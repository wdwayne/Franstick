import type { Request, Response } from 'express';
import type { AppContext } from '../../context';

/** Rotate the session ID on login / privilege change (session-fixation defence), then bind the user. */
export async function startSession(req: Request, userId: string) {
  await new Promise<void>((res, rej) => req.session.regenerate((e) => (e ? rej(e) : res())));
  req.session.userId = userId;
  await new Promise<void>((res, rej) => req.session.save((e) => (e ? rej(e) : res())));
}

export async function endSession(req: Request, res: Response) {
  await new Promise<void>((r) => req.session.destroy(() => r()));
  res.clearCookie('sid');
}

/** AUTH-14: kill every server-side session for a user (password change/reset, deactivation). */
export async function destroyUserSessions(ctx: AppContext, userId: string) {
  await ctx.prisma.$executeRaw`DELETE FROM "session" WHERE "sess"->>'userId' = ${userId}`;
}
