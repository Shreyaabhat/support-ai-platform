import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';

export function validateBody(schema: ZodType) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      // The central errorHandler turns a ZodError into a 400 response.
      return next(result.error);
    }
    req.body = result.data; // replace the raw body with the cleaned, typed one
    next();
  };
}