import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/prisma/client';

export { Prisma, PrismaClient };
export type Tx = Prisma.TransactionClient;
/** Anything that can run queries: the client itself or a transaction. */
export type Db = PrismaClient | Tx;

export const createPrisma = (url: string) => new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

/** Postgres row locks. Locking in sorted-id order everywhere keeps concurrent transactions deadlock-free. */
export async function lockRows(tx: Tx, table: 'Product' | 'Quote' | 'Cart' | 'Order' | 'CustomRequest', ids: string[]) {
  if (ids.length === 0) return [];
  const sorted = [...new Set(ids)].sort();
  return tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`);
}
