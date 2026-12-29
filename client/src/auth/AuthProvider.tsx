import axios from 'axios';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as authApi from '../api/authApi';
import { refreshSession } from '../api/client';
import FullPageMessage from '../components/FullPageMessage';
import { queryClient } from '../lib/queryClient';
import { sessionEvents } from '../lib/sessionEvents';
import type { User } from '../types/api';
import { AuthContext, type AuthContextValue } from './authContext';

type BootState = 'loading' | 'ready' | 'unreachable';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<BootState>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [attempt, setAttempt] = useState(0);

  // On every page load, ask the server whether the refresh cookie still holds a valid session.
  // React StrictMode runs this effect twice in development. Both calls share one request,
  // because refreshSession() is single-flight. Without that, the second call would look like
  // a stolen token to the server and end the session.
  useEffect(() => {
    let cancelled = false;

    refreshSession()
      .then((session) => {
        if (cancelled) return;
        setUser(session.user);
        setBoot('ready');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (axios.isAxiosError(error) && error.response?.status === 401) {
          setUser(null); // the server answered: there is no valid session
          setBoot('ready');
        } else {
          setBoot('unreachable'); // network failure or server error: we cannot tell
        }
      });

    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // The API client reports a refresh token the server rejected: the login has expired.
  useEffect(
    () =>
      sessionEvents.onExpired(() => {
        queryClient.clear();
        setUser(null);
      }),
    [],
  );

  const retry = useCallback(() => {
    setBoot('loading');
    setAttempt((n) => n + 1);
  }, []);

  const login = useCallback<AuthContextValue['login']>(async (input) => {
    const session = await authApi.login(input);
    setUser(session.user);
    return session.user;
  }, []);

  const register = useCallback<AuthContextValue['register']>(async (input) => {
    const session = await authApi.register(input);
    setUser(session.user);
    return session.user;
  }, []);

  const logout = useCallback<AuthContextValue['logout']>(async () => {
    try {
      await authApi.logout();
    } catch {
      // The local session ends even if the server could not be told.
    }
    queryClient.clear(); // never leave one user's cached data around for the next login
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, login, register, logout }),
    [user, login, register, logout],
  );

  if (boot === 'loading') {
    return <FullPageMessage title="Loading..." />;
  }

  if (boot === 'unreachable') {
    return (
      <FullPageMessage title="Cannot reach the server">
        <p className="mt-2 text-sm text-slate-500">
          Check that the API is running and your connection is working, then try again.
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-5 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Try again
        </button>
      </FullPageMessage>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}