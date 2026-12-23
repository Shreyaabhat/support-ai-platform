import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { Role } from '../../generated/prisma/enums.js';
import { AppError } from '../../utils/AppError.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import {
  generateRefreshToken,
  hashToken,
  refreshTokenExpiry,
  signAccessToken,
} from '../../utils/tokens.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
}

export interface AuthSession {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

// Computed once at startup. Used so a login for an unknown email costs the same
// time as a real one, which stops attackers from discovering which emails exist.
const dummyHash = hashPassword('not-a-real-password');

// Picks only the safe fields, so passwordHash can never leak into a response.
function toPublicUser(user: PublicUser): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

async function createSession(user: PublicUser): Promise<AuthSession> {
  const refreshToken = generateRefreshToken();
  const refreshExpiresAt = refreshTokenExpiry();

  // Only the hash is stored, never the token itself.
  await prisma.refreshToken.create({
    data: { tokenHash: hashToken(refreshToken), userId: user.id, expiresAt: refreshExpiresAt },
  });

  return {
    user: toPublicUser(user),
    accessToken: signAccessToken(user.id, user.role),
    refreshToken,
    refreshExpiresAt,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' && err !== null && 'code' in err && (err as { code: unknown }).code === 'P2002'
  );
}

export async function register(input: RegisterInput): Promise<AuthSession> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw AppError.conflict('An account with this email already exists');
  }

  const passwordHash = await hashPassword(input.password);

  let user;
  try {
    // Public registration always creates a CUSTOMER. The role is never taken from the request.
    user = await prisma.user.create({
      data: { email: input.email, name: input.name, passwordHash, role: Role.CUSTOMER },
    });
  } catch (err) {
    // Two simultaneous sign-ups can both pass the check above; the database unique rule catches the second.
    if (isUniqueViolation(err)) {
      throw AppError.conflict('An account with this email already exists');
    }
    throw err;
  }

  logger.info({ userId: user.id }, 'User registered');
  return createSession(user);
}

export async function login(input: LoginInput): Promise<AuthSession> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  const passwordMatches = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash));

  if (!user || !user.isActive || !passwordMatches) {
    logger.warn('Failed login attempt');
    // One message for every failure, so the response never says which part was wrong.
    throw AppError.unauthorized('Invalid email or password');
  }

  logger.info({ userId: user.id }, 'User logged in');
  return createSession(user);
}

export async function refresh(rawToken: string | undefined): Promise<AuthSession> {
  if (!rawToken) {
    throw AppError.unauthorized('Missing refresh token');
  }

  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { user: true },
  });
  if (!record) {
    throw AppError.unauthorized('Invalid refresh token');
  }

  if (record.revokedAt) {
    // An already-used token coming back suggests it was stolen. End all of this user's sessions.
    await prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    logger.warn({ userId: record.userId }, 'Refresh token reuse detected; all sessions revoked');
    throw AppError.unauthorized('Invalid refresh token');
  }

  if (record.expiresAt <= new Date()) {
    throw AppError.unauthorized('Refresh token expired');
  }
  if (!record.user.isActive) {
    throw AppError.unauthorized('Account is disabled');
  }

  // Rotation: revoke the old token. The "revokedAt: null" condition makes this a single
  // atomic step, so two simultaneous requests can't both succeed with the same token.
  const revoked = await prisma.refreshToken.updateMany({
    where: { id: record.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (revoked.count === 0) {
    throw AppError.unauthorized('Invalid refresh token');
  }

  return createSession(record.user);
}

export async function logout(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) {
    throw AppError.unauthorized('Account not found or disabled');
  }
  return toPublicUser(user);
}