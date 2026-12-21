import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

/** Build a fresh schema from the REAL migration files before the suite runs: proves migrations apply from empty. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://sticker:sticker@localhost:5432/sticker_test';
  if (!/test/i.test(new URL(url).pathname)) throw new Error('Refusing to run destructive tests against a database whose name does not contain "test"');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const dir = path.resolve(import.meta.dirname, '../prisma/migrations');
  const names = execFileSync('ls', [dir])
    .toString()
    .split('\n')
    .filter((n) => /^\d/.test(n))
    .sort();
  for (const n of names) await client.query(readFileSync(path.join(dir, n, 'migration.sql'), 'utf8'));
  await client.end();
}
