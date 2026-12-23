import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(AppError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

// express.json() reports client mistakes (broken JSON, body too large) as errors with a `type`.
function getBodyParserError(err: unknown): { status: number; message: string } | null {
  if (typeof err !== 'object' || err === null || !('type' in err)) return null;
  const type = (err as { type: unknown }).type;
  if (type === 'entity.parse.failed') {
    return { status: 400, message: 'Request body contains malformed JSON' };
  }
  if (type === 'entity.too.large') {
    return { status: 413, message: 'Request body is too large' };
  }
  return null;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  // Express identifies error middleware by its 4 arguments, so `_next` must stay.
  _next: NextFunction,
) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      status: 'error',
      message: 'Validation failed',
      errors: err.flatten().fieldErrors,
    });
  }

  const bodyError = getBodyParserError(err);
  if (bodyError) {
    return res.status(bodyError.status).json({ status: 'error', message: bodyError.message });
  }

  if (err instanceof AppError && err.isOperational) {
    return res.status(err.statusCode).json({ status: 'error', message: err.message });
  }

  logger.error({ err }, 'Unexpected error');
  return res.status(500).json({
    status: 'error',
    message: 'Internal server error',
    ...(env.NODE_ENV === 'development' && err instanceof Error ? { detail: err.message } : {}),
  });
}