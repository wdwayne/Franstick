import pino from 'pino';

/** Structured logs with redaction of anything credential-like (TD §6 "Logging"). */
export function createLogger(level: string) {
  return pino({
    level,
    redact: {
      paths: [
        'password',
        'newPassword',
        'currentPassword',
        'token',
        'passwordHash',
        'tokenHash',
        'sid',
        '*.password',
        '*.token',
        '*.passwordHash',
        'req.headers.cookie',
        'req.headers.authorization',
      ],
      censor: '[redacted]',
    },
  });
}
export type Logger = ReturnType<typeof createLogger>;
