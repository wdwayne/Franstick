import type { Paginated } from '@sticker/shared';

export const pageArgs = (p: { page: number; pageSize: number }) => ({ skip: (p.page - 1) * p.pageSize, take: p.pageSize });
export function paginated<T>(items: T[], total: number, p: { page: number; pageSize: number }): Paginated<T> {
  return { items, total, page: p.page, pageSize: p.pageSize, totalPages: Math.max(1, Math.ceil(total / p.pageSize)) };
}
