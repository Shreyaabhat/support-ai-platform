import axios, {
  type AxiosAdapter,
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { TokenStore } from '../lib/tokenStore';
import type { ApiSuccess, AuthSession } from '../types/api';

export interface ApiClientOptions {
  baseURL: string;
  tokenStore: TokenStore;
  // Called when the refresh token is rejected, so the app can send the user to the login page.
  onSessionExpired?: () => void;
  // Lets tests replace the network layer.
  adapter?: AxiosAdapter;
}

export interface ApiClient {
  client: AxiosInstance;
  refreshSession: () => Promise<AuthSession>;
}

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean };

// A wrong password also answers 401, but refreshing the token cannot fix that.
const NO_REFRESH_PATHS = ['/api/auth/login', '/api/auth/register', '/api/auth/refresh'];

export function createApiClient(options: ApiClientOptions): ApiClient {
  const { baseURL, tokenStore, onSessionExpired, adapter } = options;

  const client = axios.create({ baseURL, withCredentials: true, adapter });
  // A second instance without interceptors, so a failing refresh can never trigger another refresh.
  const bare = axios.create({ baseURL, withCredentials: true, adapter });

  let inFlight: Promise<AuthSession> | null = null;

  // Refresh tokens are single-use, so everyone who needs a new token at the same moment
  // must share ONE request. A second call would look like token theft to the server.
  function refreshSession(): Promise<AuthSession> {
    inFlight ??= bare
      .post<ApiSuccess<AuthSession>>('/api/auth/refresh')
      .then((response) => {
        const session = response.data.data;
        tokenStore.set(session.accessToken);
        return session;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  }

  client.interceptors.request.use((config) => {
    const token = tokenStore.get();
    if (token) {
      config.headers.set('Authorization', `Bearer ${token}`);
    }
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    async (error: unknown) => {
      if (!axios.isAxiosError(error) || !error.config) throw error;

      const original = error.config as RetriableConfig;
      const url = original.url ?? '';
      const skipRefresh = NO_REFRESH_PATHS.some((path) => url.startsWith(path));

      if (error.response?.status !== 401 || original._retried || skipRefresh) throw error;

      original._retried = true; // never retry the same request twice

      try {
        await refreshSession();
      } catch (refreshError) {
        // Only a real rejection ends the session. A network hiccup should not log anyone out.
        if (axios.isAxiosError(refreshError) && refreshError.response?.status === 401) {
          tokenStore.set(null);
          onSessionExpired?.();
        }
        throw error;
      }

      return client.request(original);
    },
  );

  return { client, refreshSession };
}