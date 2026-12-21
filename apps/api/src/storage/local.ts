import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ImageStorage, Visibility } from './types';
import { visibilityOf } from './types';

/**
 * Dev/test adapter. Public files are served by Express static from <dir>/public;
 * <dir>/private is never mounted, so private images can only leave through the authorised route.
 */
export class LocalDiskStorage implements ImageStorage {
  constructor(private readonly dir: string) {}
  get publicDir() {
    return path.join(this.dir, 'public');
  }

  private resolve(key: string) {
    const full = path.resolve(this.dir, key);
    if (!full.startsWith(path.resolve(this.dir) + path.sep)) throw new Error('Invalid storage key'); // path traversal guard
    return full;
  }
  async put({ data, ext, visibility }: { data: Buffer; ext: string; mime: string; visibility: Visibility }) {
    const key = `${visibility}/${randomUUID()}.${ext}`; // random key: nothing user-controlled in the path
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, data);
    return { key };
  }
  async delete(key: string) {
    await rm(this.resolve(key), { force: true });
  }
  publicUrl(key: string) {
    if (visibilityOf(key) !== 'public') throw new Error('Refusing to build a public URL for a private image');
    return `/api/v1/media/${key.slice('public/'.length)}`;
  }
  readPrivate(key: string) {
    if (visibilityOf(key) !== 'private') throw new Error('Not a private key');
    return readFile(this.resolve(key));
  }
}
