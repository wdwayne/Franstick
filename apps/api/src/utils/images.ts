import sharp from 'sharp';
import { AppError } from './errors';

const PNG = [0x89, 0x50, 0x4e, 0x47];
const JPG = [0xff, 0xd8, 0xff];
const startsWith = (b: Buffer, sig: number[]) => sig.every((v, i) => b[i] === v);

export interface CleanImage {
  data: Buffer;
  mime: 'image/png' | 'image/jpeg';
  ext: 'png' | 'jpg';
}

/**
 * Never trust the extension or the browser-supplied MIME type (TD §7.2).
 * 1. check the magic bytes; 2. fully decode with sharp (rejects truncated/corrupt/polyglot files);
 * 3. re-encode, which strips EXIF (GPS!) and any appended payload.
 */
export async function sanitizeImage(buf: Buffer, field = 'images'): Promise<CleanImage> {
  const bad = (message: string) => new AppError(422, 'VALIDATION_ERROR', message, { fields: [{ path: field, message }] });
  const kind = startsWith(buf, PNG) ? 'png' : startsWith(buf, JPG) ? 'jpeg' : null;
  if (!kind) throw bad('Only PNG and JPG images are allowed');
  try {
    const img = sharp(buf, { limitInputPixels: 50_000_000, failOn: 'error' });
    const meta = await img.metadata();
    if (meta.format !== kind || !meta.width || !meta.height) throw new Error('mismatch');
    const out = kind === 'png' ? await img.rotate().png().toBuffer() : await img.rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer();
    return kind === 'png' ? { data: out, mime: 'image/png', ext: 'png' } : { data: out, mime: 'image/jpeg', ext: 'jpg' };
  } catch {
    throw bad('That file is not a valid PNG or JPG image');
  }
}
