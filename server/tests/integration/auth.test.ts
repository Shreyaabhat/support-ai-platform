import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { hashToken } from '../../src/utils/tokens.js';
import { createTestUser, resetDatabase } from '../helpers/db.js';

const app = createApp();

// ---------- helpers ----------

type HasHeaders = { headers: Record<string, unknown> };

function setCookies(res: HasHeaders): string[] {
  const raw = res.headers['set-cookie'];
  return Array.isArray(raw) ? (raw as string[]) : [];
}

// The full Set-Cookie line for the refresh token, including its attributes.
function refreshCookie(res: HasHeaders): string | undefined {
  return setCookies(res).find((c) => c.startsWith('refresh_token='));
}

// Just "refresh_token=<value>", ready to send back in a Cookie request header.
function cookieHeader(res: HasHeaders): string {
  const cookie = refreshCookie(res);
  if (!cookie) throw new Error('Response did not set a refresh cookie');
  return cookie.split(';')[0];
}

function cookieValue(header: string): string {
  return header.slice('refresh_token='.length);
}

async function loginAs(email: string, password: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  expect(res.status).toBe(200);
  return {
    res,
    accessToken: res.body.data.accessToken as string,
    cookie: cookieHeader(res),
  };
}

const validRegistration = {
  name: 'Test User',
  email: 'test.user@example.com',
  password: 'Secret123',
};

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ---------- register ----------

describe('POST /api/auth/register', () => {
  it('creates a customer and returns a session', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegistration, email: 'Test.User@Example.com' });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('success');
    expect(res.body.data.user).toMatchObject({
      email: 'test.user@example.com', // lowercased
      name: 'Test User',
      role: 'CUSTOMER',
    });
    expect(typeof res.body.data.accessToken).toBe('string');

    const cookie = refreshCookie(res);
    expect(cookie).toBeDefined();
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/api/auth');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('never returns the password or its hash', async () => {
    const res = await request(app).post('/api/auth/register').send(validRegistration);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('passwordHash');
    expect(text).not.toContain('Secret123');
  });

  it('stores only a bcrypt hash of the password', async () => {
    await request(app).post('/api/auth/register').send(validRegistration);
    const user = await prisma.user.findUnique({ where: { email: validRegistration.email } });
    expect(user).not.toBeNull();
    expect(user?.passwordHash).not.toBe('Secret123');
    expect(user?.passwordHash.startsWith('$2')).toBe(true);
  });

  it('ignores a role sent in the request body', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegistration, role: 'ADMIN' });
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe('CUSTOMER');
    const user = await prisma.user.findUnique({ where: { email: validRegistration.email } });
    expect(user?.role).toBe('CUSTOMER');
  });

  it('rejects a duplicate email with 409, whatever the letter case', async () => {
    await request(app).post('/api/auth/register').send(validRegistration);
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegistration, email: 'TEST.USER@EXAMPLE.COM' });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('An account with this email already exists');
    expect(await prisma.user.count()).toBe(1);
  });

  const invalidRegistrations: Array<[string, Record<string, string>, string]> = [
    ['a name that is too short', { name: 'A' }, 'name'],
    ['a name over 100 characters', { name: 'N'.repeat(101) }, 'name'],
    ['an invalid email', { email: 'not-an-email' }, 'email'],
    ['a password under 8 characters', { password: 'Abcdef1' }, 'password'],
    ['a password without a number', { password: 'Abcdefgh' }, 'password'],
    ['a password without a letter', { password: '12345678' }, 'password'],
    ['a password over 72 characters', { password: 'A1' + 'a'.repeat(71) }, 'password'],
  ];

  it.each(invalidRegistrations)('rejects %s with 400', async (_label, override, field) => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegistration, ...override });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Validation failed');
    expect(res.body.errors).toHaveProperty(field);
    expect(await prisma.user.count()).toBe(0);
  });

  const validBoundaries: Array<[string, Record<string, string>]> = [
    ['a name of exactly 2 characters', { name: 'Al' }],
    ['a name of exactly 100 characters', { name: 'N'.repeat(100) }],
    ['a password of exactly 8 characters', { password: 'Abcdefg1' }],
    ['a password of exactly 72 characters', { password: 'A1' + 'a'.repeat(70) }],
  ];

  it.each(validBoundaries)('accepts %s', async (_label, override) => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ ...validRegistration, ...override });
    expect(res.status).toBe(201);
  });

  it('rejects an empty body with 400', async () => {
    const res = await request(app).post('/api/auth/register').send({});
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('email');
    expect(res.body.errors).toHaveProperty('password');
  });

  it('rejects malformed JSON with 400, not 500', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Request body contains malformed JSON');
  });
});

// ---------- login ----------

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await createTestUser({ email: 'ananya@example.com', password: 'Password123!' });
  });

  it('logs in with correct credentials and stores only a hashed refresh token', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ananya@example.com', password: 'Password123!' });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('ananya@example.com');
    expect(typeof res.body.data.accessToken).toBe('string');
    expect(refreshCookie(res)).toContain('HttpOnly');

    const rawToken = cookieValue(cookieHeader(res));
    const stored = await prisma.refreshToken.findMany();
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).toBe(hashToken(rawToken));
    expect(stored[0].tokenHash).not.toBe(rawToken);
  });

  it('treats the email as case-insensitive', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ANANYA@Example.com', password: 'Password123!' });
    expect(res.status).toBe(200);
  });

  it('rejects a wrong password with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ananya@example.com', password: 'Wrong-Password1' });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email or password');
    expect(refreshCookie(res)).toBeUndefined();
  });

  it('gives an unknown email the same response as a wrong password', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ananya@example.com', password: 'Wrong-Password1' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'Password123!' });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it('rejects a deactivated account even with the right password', async () => {
    await createTestUser({ email: 'gone@example.com', password: 'Password123!', isActive: false });
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'gone@example.com', password: 'Password123!' });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid email or password');
  });

  it('rejects a missing password with 400', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'ananya@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toHaveProperty('password');
  });
});

// ---------- me ----------

describe('GET /api/auth/me', () => {
  beforeEach(async () => {
    await createTestUser({ email: 'ananya@example.com', password: 'Password123!' });
  });

  it('returns the current user for a valid token', async () => {
    const { accessToken } = await loginAs('ananya@example.com', 'Password123!');
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('ananya@example.com');
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('rejects a request without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Missing access token');
  });

  it('rejects a non-Bearer Authorization header', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Token abc');
    expect(res.status).toBe(401);
  });

  it('rejects a garbage token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid or expired access token');
  });

  it('rejects an expired token', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ananya@example.com' } });
    const expired = jwt.sign(
      { role: 'CUSTOMER', exp: Math.floor(Date.now() / 1000) - 60 },
      env.JWT_ACCESS_SECRET,
      { subject: user.id },
    );
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ananya@example.com' } });
    const forged = jwt.sign({ role: 'ADMIN' }, 'a-completely-different-secret-value-123456', {
      subject: user.id,
    });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('rejects a still-valid token once the account is deactivated', async () => {
    const { accessToken } = await loginAs('ananya@example.com', 'Password123!');
    await prisma.user.update({ where: { email: 'ananya@example.com' }, data: { isActive: false } });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(401);
  });
});

// ---------- refresh ----------

describe('POST /api/auth/refresh', () => {
  beforeEach(async () => {
    await createTestUser({ email: 'ananya@example.com', password: 'Password123!' });
  });

  it('issues a new session and rotates the refresh token', async () => {
    const { cookie: oldCookie } = await loginAs('ananya@example.com', 'Password123!');

    const res = await request(app).post('/api/auth/refresh').set('Cookie', oldCookie);
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('ananya@example.com');
    expect(typeof res.body.data.accessToken).toBe('string');

    const newCookie = cookieHeader(res);
    expect(newCookie).not.toBe(oldCookie);

    const oldRecord = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(cookieValue(oldCookie)) },
    });
    expect(oldRecord?.revokedAt).toBeInstanceOf(Date);

    const newRecord = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(cookieValue(newCookie)) },
    });
    expect(newRecord?.revokedAt).toBeNull();
  });

  it('treats a reused token as theft and revokes every session of that user', async () => {
    const { cookie: first } = await loginAs('ananya@example.com', 'Password123!');

    const rotated = await request(app).post('/api/auth/refresh').set('Cookie', first);
    expect(rotated.status).toBe(200);
    const second = cookieHeader(rotated);

    // The first token was already used. Presenting it again must fail...
    const reuse = await request(app).post('/api/auth/refresh').set('Cookie', first);
    expect(reuse.status).toBe(401);

    // ...and the legitimate newer token is now dead as well.
    const afterReuse = await request(app).post('/api/auth/refresh').set('Cookie', second);
    expect(afterReuse.status).toBe(401);

    expect(await prisma.refreshToken.count({ where: { revokedAt: null } })).toBe(0);
  });

  it('rejects a request with no cookie', async () => {
    const res = await request(app).post('/api/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Missing refresh token');
  });

  it('rejects an unknown token and clears the cookie', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', 'refresh_token=garbage');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid refresh token');
    expect(refreshCookie(res)).toMatch(/^refresh_token=;/);
  });

  it('rejects an expired refresh token', async () => {
    const { cookie } = await loginAs('ananya@example.com', 'Password123!');
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(cookieValue(cookie)) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Refresh token expired');
  });

  it('rejects a refresh for a deactivated account', async () => {
    const { cookie } = await loginAs('ananya@example.com', 'Password123!');
    await prisma.user.update({ where: { email: 'ananya@example.com' }, data: { isActive: false } });
    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Account is disabled');
  });
});

// ---------- logout ----------

describe('POST /api/auth/logout', () => {
  beforeEach(async () => {
    await createTestUser({ email: 'ananya@example.com', password: 'Password123!' });
  });

  it('revokes the refresh token, clears the cookie and blocks further refreshes', async () => {
    const { cookie } = await loginAs('ananya@example.com', 'Password123!');

    const res = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(204);
    expect(refreshCookie(res)).toMatch(/^refresh_token=;/);

    const record = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(cookieValue(cookie)) },
    });
    expect(record?.revokedAt).toBeInstanceOf(Date);

    const refreshAgain = await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(refreshAgain.status).toBe(401);
  });

  it('succeeds even when no one is logged in', async () => {
    const res = await request(app).post('/api/auth/logout');
    expect(res.status).toBe(204);
  });

  it('succeeds with an unknown cookie and changes nothing', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', 'refresh_token=garbage');
    expect(res.status).toBe(204);
    expect(await prisma.refreshToken.count()).toBe(0);
  });
});