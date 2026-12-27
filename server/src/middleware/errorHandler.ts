import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';
import { MAX_FILES_PER_UPLOAD, MAX_FILE_SIZE_BYTES } from './upload.js';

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

// Multer reports upload limit problems as errors named "MulterError" with a code.
function getUploadError(err: unknown): { status: number; message: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const { name, code } = err as { name?: unknown; code?: unknown };
  if (name !== 'MulterError' || typeof code !== 'string') return null;

  switch (code) {
    case 'LIMIT_FILE_SIZE':
      return {
        status: 413,
        message: `A file is too large. Each file can be at most ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB`,
      };
    case 'LIMIT_FILE_COUNT':
    case 'LIMIT_UNEXPECTED_FILE':
      return {
        status: 400,
        message: `Send up to ${MAX_FILES_PER_UPLOAD} files at a time, in the "files" field`,
      };
    default:
      return { status: 400, message: 'The upload could not be processed' };
  }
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

  const uploadError = getUploadError(err);
  if (uploadError) {
    return res.status(uploadError.status).json({ status: 'error', message: uploadError.message });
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