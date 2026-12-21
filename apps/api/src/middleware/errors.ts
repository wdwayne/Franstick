import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../db';
import type { Logger } from '../config/logger';
import { AppError } from '../utils/errors';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found' } });
};

const body = (code: string, message: string, details?: unknown) => ({ success: false, error: { code, message, ...(details ? { details } : {}) } });

export const errorHandler =
  (log: Logger): ErrorRequestHandler =>
  (err, req, res, _next) => {
    if (err instanceof AppError) {
      return void res.status(err.status).json(body(err.code, err.message, err.details));
    }
    if (err instanceof ZodError) {
      const fields = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return void res.status(422).json(body('VALIDATION_ERROR', 'Some fields are invalid', { fields }));
    }
    const type = (err as { type?: string }).type;
    if (type === 'entity.parse.failed') return void res.status(400).json(body('BAD_REQUEST', 'Malformed JSON body'));
    if (type === 'entity.too.large') return void res.status(413).json(body('PAYLOAD_TOO_LARGE', 'Request body is too large'));
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') return void res.status(409).json(body('CONFLICT', 'That record already exists'));
      if (err.code === 'P2034') return void res.status(409).json(body('CONFLICT', 'The system was busy; please retry'));
    }
    // Unexpected: log everything server-side, reveal nothing to the client (never a stack trace).
    log.error({ err: { message: (err as Error).message, stack: (err as Error).stack }, method: req.method, path: req.path }, 'unhandled error');
    res.status(500).json(body('INTERNAL_ERROR', 'Something went wrong. Please try again.'));
  };
