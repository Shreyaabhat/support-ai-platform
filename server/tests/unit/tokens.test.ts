import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import {
  generateRefreshToken,
  hashToken,
  refreshTokenExpiry,
  signAccessToken,
  verifyAccessToken,
} from '../../src/utils/tokens.js';

describe('access tokens', () => {
  it('round-trips the user id and role', () => {
    const token = signAccessToken('user-123', 'AGENT');
    const payload = verifyAccessToken(token);
    expect(payload.sub).toBe('user-123');
    expect(payload.role).toBe('AGENT');
  });

  it('rejects a token signed with a different secret', () => {
    const forged = jwt.sign({ role: 'ADMIN' }, 'a-completely-different-secret-value-123456', {
      subject: 'user-123',
    });
    expect(() => verifyAccessToken(forged)).toThrow();
  });

  it('rejects an expired token', () => {
    const expired = jwt.sign(
      { role: 'CUSTOMER', exp: Math.floor(Date.now() / 1000) - 60 },
      env.JWT_ACCESS_SECRET,
      { subject: 'user-123' },
    );
    expect(() => verifyAccessToken(expired)).toThrow();
  });

  it('rejects a token carrying an unknown role', () => {
    const odd = jwt.sign({ role: 'SUPERUSER' }, env.JWT_ACCESS_SECRET, { subject: 'user-123' });
    expect(() => verifyAccessToken(odd)).toThrow('Invalid token payload');
  });

  it('rejects garbage input', () => {
    expect(() => verifyAccessToken('not-a-token')).toThrow();
    expect(() => verifyAccessToken('')).toThrow();
  });
});

describe('refresh tokens', () => {
  it('generates a long random token', () => {
    const token = generateRefreshToken();
    expect(token).toMatch(/^[0-9a-f]{96}$/);
  });

  it('generates a different token every time', () => {
    expect(generateRefreshToken()).not.toBe(generateRefreshToken());
  });

  it('hashes deterministically to 64 hex characters', () => {
    const hash = hashToken('some-token');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken('some-token')).toBe(hash);
  });

  it('gives different hashes for different tokens and never returns the token itself', () => {
    expect(hashToken('token-a')).not.toBe(hashToken('token-b'));
    expect(hashToken('token-a')).not.toBe('token-a');
  });

  it('sets the expiry exactly the configured number of days ahead', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(refreshTokenExpiry(now).toISOString()).toBe('2026-01-08T00:00:00.000Z');
  });
});