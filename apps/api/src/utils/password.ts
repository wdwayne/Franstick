import { hash, verify } from '@node-rs/argon2';
import type { Algorithm } from '@node-rs/argon2';
import { AppError } from './errors';
import { isCommonPassword } from './commonPasswords';

// OWASP-recommended Argon2id minimum: 19 MiB memory, 2 iterations, 1 lane.
// algorithm 2 = Argon2id (the const enum can't be imported as a value under isolatedModules)
const OPTS = { algorithm: 2 as Algorithm, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw: string) => hash(pw, OPTS);
export async function verifyPassword(hashed: string, pw: string): Promise<boolean> {
  try {
    return await verify(hashed, pw);
  } catch {
    return false; // malformed hash (e.g. anonymised account) never verifies
  }
}

/** Precomputed hash so login does equal work whether or not the account exists (timing-safe enumeration defence). */
let dummy: Promise<string> | undefined;
export const dummyVerify = async (pw: string) => verifyPassword(await (dummy ??= hashPassword('dummy-password-for-timing')), pw);

export function assertAcceptablePassword(pw: string, context: { email?: string; name?: string } = {}) {
  if (isCommonPassword(pw, context)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'That password is too common. Please choose a less predictable one.', {
      fields: [{ path: 'password', message: 'That password is too common. Please choose a less predictable one.' }],
    });
  }
}
