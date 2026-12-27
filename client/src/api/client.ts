import { env } from '../lib/env';
import { sessionEvents } from '../lib/sessionEvents';
import { tokenStore } from '../lib/tokenStore';
import { createApiClient } from './createApiClient';

export const { client: api, refreshSession } = createApiClient({
  baseURL: env.VITE_API_URL,
  tokenStore,
  onSessionExpired: sessionEvents.emitExpired,
});