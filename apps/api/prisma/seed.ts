import 'dotenv/config';
import { createPrisma } from '../src/db';

/** Idempotent reference-data seed (SEP-TD-001 §3.4). Safe to run in every environment, including production. */
const prisma = createPrisma(process.env.DATABASE_URL ?? 'postgresql://sticker:sticker@localhost:5432/sticker_dev');
const locations = [
  { name: 'Kingston', deliveryFeeJmd: 100 },
  { name: 'Christiana', deliveryFeeJmd: 100 },
  { name: 'Mandeville', deliveryFeeJmd: 0 },
];
for (const l of locations) {
  await prisma.deliveryLocation.upsert({
    where: { name: l.name },
    update: { deliveryFeeJmd: l.deliveryFeeJmd, isActive: true },
    create: { ...l, isActive: true },
  });
}
console.log(`Seeded ${locations.length} delivery locations.`);
await prisma.$disconnect();
