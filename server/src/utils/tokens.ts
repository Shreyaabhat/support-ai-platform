import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import type { Role } from '../generated/prisma/enums.js';

export interface AccessTokenPayload {
  sub: string; // user id
  role: Role;
}

// The token's contents are untrusted input, so we validate them too.
const payloadSchema = z.object({
  sub: z.string().min(1),
  role: z.enum(['CUSTOMER', 'AGENT', 'ADMIN']),
});

export function signAccessToken(userId: string, role: Role): string {
  return jwt.sign({ role }, env.JWT_ACCESS_SECRET, {
    subject: userId,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    algorithm: 'HS256',
  });
}

// Throws if the token is expired, tampered with, or has an unexpected shape.
export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  const parsed = payloadSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new Error('Invalid token payload');
  }
  return parsed.data;
}

// Refresh tokens are random strings, not JWTs. Only their hash goes in the database.
export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}