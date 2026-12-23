import type { Request, Response } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';
import * as authService from './auth.service.js';

const REFRESH_COOKIE = 'refresh_token';
const isProduction = env.NODE_ENV === 'production';

const cookieOptions = {
  httpOnly: true, // JavaScript on the page cannot read this cookie
  secure: isProduction, // HTTPS only in production
  // In production the frontend and API live on different sites, so the cookie must be
  // allowed cross-site ("none", which requires secure). Locally, "lax" is enough.
  sameSite: isProduction ? ('none' as const) : ('lax' as const),
  path: '/api/auth', // the browser only sends it to the auth endpoints
};

function sendSession(res: Response, session: authService.AuthSession, statusCode: number) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, {
    ...cookieOptions,
    expires: session.refreshExpiresAt,
  });
  res.status(statusCode).json({
    status: 'success',
    data: { user: session.user, accessToken: session.accessToken },
  });
}

function readRefreshCookie(req: Request): string | undefined {
  const value: unknown = req.cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// req.body was already validated and cleaned by validateBody before these run.
export async function register(req: Request, res: Response) {
  const session = await authService.register(req.body as RegisterInput);
  sendSession(res, session, 201);
}

export async function login(req: Request, res: Response) {
  const session = await authService.login(req.body as LoginInput);
  sendSession(res, session, 200);
}

export async function refresh(req: Request, res: Response) {
  try {
    const session = await authService.refresh(readRefreshCookie(req));
    sendSession(res, session, 200);
  } catch (err) {
    // A bad cookie is useless, so remove it from the browser.
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
    throw err;
  }
}

export async function logout(req: Request, res: Response) {
  await authService.logout(readRefreshCookie(req));
  res.clearCookie(REFRESH_COOKIE, cookieOptions);
  res.status(204).send();
}

export async function me(req: Request, res: Response) {
  if (!req.user) {
    throw AppError.unauthorized();
  }
  const user = await authService.getCurrentUser(req.user.id);
  res.status(200).json({ status: 'success', data: { user } });
}