import multer from 'multer';
import type { RequestHandler } from 'express';
import { AppError } from '../utils/errors';

/** Multipart parsing with hard limits; files stay in memory just long enough to be validated, then go to storage. */
export function imageUpload(opts: { field: string; maxCount: number; maxBytes: number }): RequestHandler {
  const mb = Math.round(opts.maxBytes / 1024 / 1024);
  const parser = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: opts.maxBytes, files: opts.maxCount, fields: 5, parts: opts.maxCount + 6 },
  }).array(opts.field, opts.maxCount);
  return (req, res, next) =>
    parser(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        const msg =
          err.code === 'LIMIT_FILE_SIZE'
            ? `Each image must be ${mb} MB or smaller`
            : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
              ? `You can upload at most ${opts.maxCount} images`
              : 'Invalid upload';
        return next(new AppError(422, 'VALIDATION_ERROR', msg, { fields: [{ path: opts.field, message: msg }] }));
      }
      next(err);
    });
}
export const uploadedFiles = (req: { files?: unknown }) => (Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : []);
