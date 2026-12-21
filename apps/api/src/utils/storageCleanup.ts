import type { AppContext } from '../context';

/** TD §7.2: delete external objects when records are removed; if storage is down, queue a retry instead of failing the request. */
export async function deleteStorageObjects(ctx: AppContext, keys: string[]) {
  for (const key of keys) {
    try {
      await ctx.storage.delete(key);
    } catch (e) {
      ctx.log.warn({ key, err: (e as Error).message }, 'storage delete failed; queued for retry');
      await ctx.prisma.storageCleanupTask.create({
        data: { storageKey: key, isPrivate: key.startsWith('private/'), lastError: (e as Error).message.slice(0, 200) },
      });
    }
  }
}

export async function runStorageCleanup(ctx: AppContext) {
  const tasks = await ctx.prisma.storageCleanupTask.findMany({ where: { attempts: { lt: 10 } }, take: 25 });
  for (const t of tasks) {
    try {
      await ctx.storage.delete(t.storageKey);
      await ctx.prisma.storageCleanupTask.delete({ where: { id: t.id } });
    } catch (e) {
      await ctx.prisma.storageCleanupTask.update({ where: { id: t.id }, data: { attempts: { increment: 1 }, lastError: (e as Error).message.slice(0, 200) } });
    }
  }
}
