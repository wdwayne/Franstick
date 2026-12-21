import { z } from 'zod';
import { notFound } from './errors';

const uuid = z.uuid();
/** A malformed id can never match a row, so answer 404 instead of letting Postgres throw a cast error. */
export function parseId(raw: unknown, what = 'Resource'): string {
  const r = uuid.safeParse(raw);
  if (!r.success) throw notFound(what);
  return r.data;
}
