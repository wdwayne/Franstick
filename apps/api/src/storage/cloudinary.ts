import { createHash, randomUUID } from 'node:crypto';
import type { ImageStorage, Visibility } from './types';
import { visibilityOf } from './types';

/**
 * Cloudinary adapter using the REST API directly (no SDK dependency).
 * Public images use delivery type "upload"; custom-request images use type "authenticated", which
 * Cloudinary refuses to serve without a signature, so the API fetches them server-side after authorisation.
 *
 * NOTE: written against Cloudinary's documented signing rules but NOT exercised against a live account
 * in this repository's test suite (no network access during development). Run the staging smoke test
 * (docs/DEPLOYMENT.md) before relying on it.
 */
export class CloudinaryStorage implements ImageStorage {
  constructor(private readonly c: { cloudName: string; apiKey: string; apiSecret: string }) {}

  private sign(params: Record<string, string>) {
    const toSign = Object.keys(params)
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&');
    return createHash('sha1')
      .update(toSign + this.c.apiSecret)
      .digest('hex');
  }
  private publicId(key: string) {
    return key.replace(/\.[a-z]+$/, '');
  }
  private type(key: string) {
    return visibilityOf(key) === 'private' ? 'authenticated' : 'upload';
  }

  async put({ data, mime, ext, visibility }: { data: Buffer; ext: string; mime: string; visibility: Visibility }) {
    const key = `${visibility}/${randomUUID()}.${ext}`;
    const params = { public_id: this.publicId(key), timestamp: String(Math.floor(Date.now() / 1000)), type: this.type(key) };
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(data)], { type: mime }), `${randomUUID()}.${ext}`);
    for (const [k, v] of Object.entries(params)) form.set(k, v);
    form.set('api_key', this.c.apiKey);
    form.set('signature', this.sign(params));
    const res = await fetch(`https://api.cloudinary.com/v1_1/${this.c.cloudName}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Cloudinary upload failed (${res.status})`);
    return { key };
  }
  async delete(key: string) {
    const params = { invalidate: 'true', public_id: this.publicId(key), timestamp: String(Math.floor(Date.now() / 1000)), type: this.type(key) };
    const body = new URLSearchParams({ ...params, api_key: this.c.apiKey, signature: this.sign(params) });
    const res = await fetch(`https://api.cloudinary.com/v1_1/${this.c.cloudName}/image/destroy`, { method: 'POST', body, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Cloudinary delete failed (${res.status})`);
  }
  publicUrl(key: string) {
    if (visibilityOf(key) !== 'public') throw new Error('Refusing to build a public URL for a private image');
    return `https://res.cloudinary.com/${this.c.cloudName}/image/upload/f_auto,q_auto,w_900/${this.publicId(key)}`;
  }
  async readPrivate(key: string) {
    const id = this.publicId(key);
    const sig = createHash('sha1')
      .update(id + this.c.apiSecret)
      .digest('base64url')
      .slice(0, 8);
    const res = await fetch(`https://res.cloudinary.com/${this.c.cloudName}/image/authenticated/s--${sig}--/${id}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Cloudinary fetch failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
}
