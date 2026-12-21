import type { Env } from '../config/env';
import { CloudinaryStorage } from './cloudinary';
import { LocalDiskStorage } from './local';
import type { ImageStorage } from './types';

export * from './types';
export { LocalDiskStorage };
export function createStorage(env: Env): ImageStorage {
  if (env.IMAGE_PROVIDER === 'cloudinary') {
    return new CloudinaryStorage({ cloudName: env.CLOUDINARY_CLOUD_NAME!, apiKey: env.CLOUDINARY_API_KEY!, apiSecret: env.CLOUDINARY_API_SECRET! });
  }
  return new LocalDiskStorage(env.UPLOAD_DIR);
}
