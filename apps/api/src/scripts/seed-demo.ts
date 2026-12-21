import 'dotenv/config';
import sharp from 'sharp';
import { loadEnv } from '../config/env';
import { createContext } from '../bootstrap';

/** DEMO DATA ONLY (never run in production): categories + products with generated sticker-style images. */
const env = loadEnv();
if (env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
const ctx = createContext(env);

const palette = ['#009B3A', '#FED100', '#111111', '#E4572E', '#29A0B1', '#8E5BD9'];
const sticker = (label: string, i: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="#fffdf5"/>
   <circle cx="300" cy="300" r="250" fill="${palette[i % 6]}" stroke="#111" stroke-width="14"/>
   <circle cx="300" cy="300" r="250" fill="none" stroke="#fff" stroke-width="22" stroke-dasharray="2 40" opacity=".5"/>
   <text x="300" y="330" font-family="sans-serif" font-size="150" font-weight="900" text-anchor="middle" fill="${i % 6 === 1 ? '#111' : '#fff'}">${label}</text></svg>`,
  );

const catalogue: Record<string, [string, string, number, number][]> = {
  'Island Vibes': [
    ['accentset Palm', 'SP', 450, 25],
    ['Irie Wave', 'IW', 400, 30],
    ['Yard Style', 'YS', 500, 12],
  ],
  'Food & Drink': [
    ['Jerk Chicken', 'JC', 450, 20],
    ['Ackee & Saltfish', 'AS', 500, 3],
    ['Sorrel Season', 'SS', 400, 0],
  ],
  'Funny & Cute': [
    ['Bwoy Dem', 'BD', 350, 40],
    ['Likkle But Tallawah', 'LT', 600, 8],
  ],
};
let n = 0;
for (const [cat, items] of Object.entries(catalogue)) {
  const category = await ctx.prisma.category.upsert({ where: { name: cat }, update: {}, create: { name: cat } });
  for (const [name, label, price, stock] of items) {
    if (await ctx.prisma.product.findFirst({ where: { name } })) continue;
    const png = await sharp(sticker(label, n)).png().toBuffer();
    const { key } = await ctx.storage.put({ data: png, ext: 'png', mime: 'image/png', visibility: 'public' });
    await ctx.prisma.product.create({
      data: {
        name,
        categoryId: category.id,
        priceJmd: price,
        stockQuantity: stock,
        description: `${name}: a die-cut vinyl sticker, waterproof and UV resistant. Made in Jamaica.`,
        images: { create: { storageKey: key, displayOrder: 0 } },
        ...(stock > 0 ? { inventoryMovements: { create: { quantityChange: stock, reason: 'INITIAL_STOCK', idempotencyKey: `demo-initial:${name}` } } } : {}),
      },
    });
    n++;
  }
}
console.log(`Demo data ready (${n} new products).`);
await ctx.prisma.$disconnect();
