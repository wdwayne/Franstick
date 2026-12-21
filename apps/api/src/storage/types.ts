export type Visibility = 'public' | 'private';

/** Image storage behind an interface so providers can be swapped (TD §2.4). Keys carry their visibility prefix. */
export interface ImageStorage {
  put(input: { data: Buffer; ext: string; mime: string; visibility: Visibility }): Promise<{ key: string }>;
  delete(key: string): Promise<void>;
  /** Public (catalogue) images only. Throws for private keys. */
  publicUrl(key: string): string;
  /** Private (custom request) images: bytes are only ever handed to the authorised API route. */
  readPrivate(key: string): Promise<Buffer>;
}
export const visibilityOf = (key: string): Visibility => (key.startsWith('private/') ? 'private' : 'public');
