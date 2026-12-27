import { AxiosError, type AxiosAdapter, type AxiosResponse } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { createTokenStore } from '../lib/tokenStore';
import { createApiClient } from './createApiClient';

// ---------- a fake server, so no real network is used ----------

interface Call {
  method: string;
  url: string;
  authorization: string | undefined;
}

type Reply = { status: number; data?: unknown } | 'network-error';

function fakeServer(handler: (call: Call) => Reply | Promise<Reply>) {
  const calls: Call[] = [];

  const adapter: AxiosAdapter = async (config) => {
    const authorization = config.headers.get('Authorization');
    const call: Call = {
      method: (config.method ?? 'get').toUpperCase(),
      url: config.url ?? '',
      authorization: typeof authorization === 'string' ? authorization : undefined,
    };
    calls.push(call);

    const reply = await handler(call);
    if (reply === 'network-error') {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config);
    }

    const response: AxiosResponse = {
      data: reply.data,
      status: reply.status,
      statusText: '',
      headers: {},
      config,
    };
    if (reply.status >= 200 && reply.status < 300) return response;
    throw new AxiosError(
      `Request failed with status code ${reply.status}`,
      AxiosError.ERR_BAD_REQUEST,
      config,
      null,
      response,
    );
  };

  return { adapter, calls };
}

function setup(handler: (call: Call) => Reply | Promise<Reply>, token: string | null = 'old-token') {
  const server = fakeServer(handler);
  const store = createTokenStore();
  store.set(token);
  const onSessionExpired = vi.fn();
  const api = createApiClient({
    baseURL: 'http://api.test',
    tokenStore: store,
    onSessionExpired,
    adapter: server.adapter,
  });
  return { ...api, store, onSessionExpired, calls: server.calls };
}

const sessionBody = (token: string) => ({
  status: 'success',
  data: {
    user: {
      id: 'user-1',
      email: 'ananya@example.com',
      name: 'Ananya',
      role: 'CUSTOMER',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    accessToken: token,
  },
});

const ok = (data: unknown = {}): Reply => ({ status: 200, data: { status: 'success', data } });
const unauthorized: Reply = {
  status: 401,
  data: { status: 'error', message: 'Invalid or expired access token' },
};
const refreshCount = (calls: Call[]) => calls.filter((c) => c.url === '/api/auth/refresh').length;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// A server that rejects the old token, accepts only "new-token", and hands that out on refresh.
const expiredTokenServer = (call: Call): Reply => {
  if (call.url === '/api/auth/refresh') return { status: 200, data: sessionBody('new-token') };
  return call.authorization === 'Bearer new-token' ? ok() : unauthorized;
};

// ---------- tests ----------

describe('request headers', () => {
  it('sends the access token as a Bearer header', async () => {
    const { client, calls } = setup(() => ok());
    await client.get('/api/tickets');
    expect(calls[0].authorization).toBe('Bearer old-token');
  });

  it('sends no Authorization header when logged out', async () => {
    const { client, calls } = setup(() => ok(), null);
    await client.get('/api/tickets');
    expect(calls[0].authorization).toBeUndefined();
  });
});

describe('automatic token refresh', () => {
  it('refreshes once on a 401 and retries the request with the new token', async () => {
    const { client, calls, store } = setup(expiredTokenServer);

    const response = await client.get('/api/tickets');

    expect(response.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual(['/api/tickets', '/api/auth/refresh', '/api/tickets']);
    expect(calls[2].authorization).toBe('Bearer new-token');
    expect(store.get()).toBe('new-token');
  });

  it('shares one refresh between simultaneous 401s', async () => {
    const handler = async (call: Call): Promise<Reply> => {
      if (call.url === '/api/auth/refresh') {
        await delay(20); // keeps the refresh in flight while the other 401s arrive
        return { status: 200, data: sessionBody('new-token') };
      }
      return call.authorization === 'Bearer new-token' ? ok() : unauthorized;
    };
    const { client, calls } = setup(handler);

    const results = await Promise.all([
      client.get('/api/tickets'),
      client.get('/api/tickets/1'),
      client.get('/api/auth/me'),
    ]);

    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshCount(calls)).toBe(1);
  });

  it('can refresh again after an earlier refresh has finished', async () => {
    let current = 'old-token';
    let refreshes = 0;
    const handler = (call: Call): Reply => {
      if (call.url === '/api/auth/refresh') {
        refreshes += 1;
        current = `token-${refreshes}`;
        return { status: 200, data: sessionBody(current) };
      }
      return call.authorization === `Bearer ${current}` ? ok() : unauthorized;
    };
    const { client, calls } = setup(handler);

    expect((await client.get('/api/tickets')).status).toBe(200);
    expect(refreshCount(calls)).toBe(0);

    current = 'revoked-1';
    expect((await client.get('/api/tickets')).status).toBe(200);
    current = 'revoked-2';
    expect((await client.get('/api/tickets')).status).toBe(200);

    expect(refreshes).toBe(2);
  });

  it('does not try to refresh when a login fails with a wrong password', async () => {
    const { client, calls, onSessionExpired } = setup(() => ({
      status: 401,
      data: { status: 'error', message: 'Invalid email or password' },
    }));

    await expect(
      client.post('/api/auth/login', { email: 'a@example.com', password: 'wrong' }),
    ).rejects.toMatchObject({ response: { status: 401 } });

    expect(calls).toHaveLength(1);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('gives up after one retry if the retried request is still unauthorized', async () => {
    const handler = (call: Call): Reply =>
      call.url === '/api/auth/refresh' ? { status: 200, data: sessionBody('new-token') } : unauthorized;
    const { client, calls } = setup(handler);

    await expect(client.get('/api/tickets')).rejects.toMatchObject({ response: { status: 401 } });

    expect(calls.map((c) => c.url)).toEqual(['/api/tickets', '/api/auth/refresh', '/api/tickets']);
  });

  it('ends the session when the refresh token is rejected', async () => {
    const handler = (call: Call): Reply =>
      call.url === '/api/auth/refresh'
        ? { status: 401, data: { status: 'error', message: 'Refresh token expired' } }
        : unauthorized;
    const { client, store, onSessionExpired } = setup(handler);

    await expect(client.get('/api/tickets')).rejects.toMatchObject({
      response: { status: 401, data: { message: 'Invalid or expired access token' } },
    });

    expect(store.get()).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('keeps the session when the refresh fails because of a network problem', async () => {
    const handler = (call: Call): Reply => (call.url === '/api/auth/refresh' ? 'network-error' : unauthorized);
    const { client, store, onSessionExpired } = setup(handler);

    await expect(client.get('/api/tickets')).rejects.toMatchObject({ response: { status: 401 } });

    expect(store.get()).toBe('old-token');
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it.each([403, 404, 409, 500])('passes a %i response through without refreshing', async (status) => {
    const { client, calls, onSessionExpired } = setup(() => ({
      status,
      data: { status: 'error', message: 'nope' },
    }));

    await expect(client.get('/api/tickets')).rejects.toMatchObject({ response: { status } });

    expect(calls).toHaveLength(1);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});

describe('refreshSession (used when the app starts)', () => {
  it('stores the new token and shares one request between simultaneous callers', async () => {
    const { refreshSession, calls, store } = setup(async () => {
      await delay(20);
      return { status: 200, data: sessionBody('fresh-token') };
    }, null);

    const [first, second] = await Promise.all([refreshSession(), refreshSession()]);

    expect(refreshCount(calls)).toBe(1);
    expect(first.accessToken).toBe('fresh-token');
    expect(second).toBe(first);
    expect(store.get()).toBe('fresh-token');
  });
});