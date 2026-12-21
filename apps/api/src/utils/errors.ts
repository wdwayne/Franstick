/** One error type for every expected failure; the error middleware turns it into the standard envelope. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const forbidden = (msg = 'You do not have permission to do that') => new AppError(403, 'FORBIDDEN', msg);
export const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', 'Please sign in to continue');
export const validation = (message: string, details?: Record<string, unknown>) => new AppError(422, 'VALIDATION_ERROR', message, details);
