import type { CategoryDto, ProductDto } from '@sticker/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../db';

export const productInclude = { category: true, images: { orderBy: { displayOrder: 'asc' } } } satisfies Prisma.ProductInclude;
export type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

export const toCategoryDto = (c: { id: string; name: string; isActive: boolean }, admin = false): CategoryDto => ({
  id: c.id,
  name: c.name,
  ...(admin ? { isActive: c.isActive } : {}),
});

/** Public DTOs never expose exact stock (CAT-06 only needs inStock); admins see everything. */
export function toProductDto(ctx: AppContext, p: ProductRow, admin = false): ProductDto {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    priceJmd: p.priceJmd,
    category: toCategoryDto(p.category, admin),
    images: p.images.map((i) => ({ id: i.id, url: ctx.storage.publicUrl(i.storageKey), alt: `${p.name} sticker` })),
    inStock: p.stockQuantity > 0,
    createdAt: p.createdAt.toISOString(),
    ...(admin ? { isActive: p.isActive, stockQuantity: p.stockQuantity } : {}),
  };
}

export const firstImageUrl = (ctx: AppContext, p: { images: { storageKey: string }[] }) => {
  const k = p.images[0]?.storageKey;
  return k ? ctx.storage.publicUrl(k) : null;
};
