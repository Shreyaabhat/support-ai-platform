import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { Role } from '../../src/generated/prisma/enums.js';
import { requireAuth, requireRole } from '../../src/middleware/auth.js';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';
import { signAccessToken } from '../../src/utils/tokens.js';

function buildApp() {
  const app = express();
  app.get('/any-user', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });
  app.get('/admin-only', requireAuth, requireRole(Role.ADMIN), (_req, res) => {
    res.json({ ok: true });
  });
  app.get('/staff-only', requireAuth, requireRole(Role.AGENT, Role.ADMIN), (_req, res) => {
    res.json({ ok: true });
  });
  // Deliberate mistake: requireRole without requireAuth in front of it.
  app.get('/misconfigured', requireRole(Role.ADMIN), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = buildApp();
const bearer = (role: Role) => `Bearer ${signAccessToken('user-1', role)}`;

describe('requireAuth', () => {
  it('rejects a request with no Authorization header', async () => {
    const res = await request(app).get('/any-user');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Missing access token');
  });

  it('rejects a non-Bearer scheme', async () => {
    const res = await request(app).get('/any-user').set('Authorization', 'Basic dXNlcjpwYXNz');
    expect(res.status).toBe(401);
  });

  it('rejects a garbage token', async () => {
    const res = await request(app).get('/any-user').set('Authorization', 'Bearer not.a.token');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Invalid or expired access token');
  });

  it('rejects an expired token', async () => {
    const expired = jwt.sign(
      { role: 'ADMIN', exp: Math.floor(Date.now() / 1000) - 60 },
      env.JWT_ACCESS_SECRET,
      { subject: 'user-1' },
    );
    const res = await request(app).get('/any-user').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('puts the user id and role on the request for a valid token', async () => {
    const res = await request(app).get('/any-user').set('Authorization', bearer(Role.AGENT));
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ id: 'user-1', role: 'AGENT' });
  });
});

describe('requireRole', () => {
  const cases: Array<[string, string, Role, number]> = [
    ['customer', '/admin-only', Role.CUSTOMER, 403],
    ['agent', '/admin-only', Role.AGENT, 403],
    ['admin', '/admin-only', Role.ADMIN, 200],
    ['customer', '/staff-only', Role.CUSTOMER, 403],
    ['agent', '/staff-only', Role.AGENT, 200],
    ['admin', '/staff-only', Role.ADMIN, 200],
  ];

  it.each(cases)('a %s requesting %s (token role %s) gets %i', async (_name, path, role, expected) => {
    const res = await request(app).get(path).set('Authorization', bearer(role));
    expect(res.status).toBe(expected);
  });

  it('gives 403 (not 401) to a logged-in user without permission', async () => {
    const res = await request(app).get('/admin-only').set('Authorization', bearer(Role.CUSTOMER));
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('You do not have permission to perform this action');
  });

  it('gives 401 when no token is sent at all', async () => {
    const res = await request(app).get('/admin-only');
    expect(res.status).toBe(401);
  });

  it('fails closed with 401 if requireAuth was forgotten on a route', async () => {
    const res = await request(app).get('/misconfigured').set('Authorization', bearer(Role.ADMIN));
    expect(res.status).toBe(401);
  });
});