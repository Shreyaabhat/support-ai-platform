import { tokenStore } from '../lib/tokenStore';
import type { ApiSuccess, AuthSession } from '../types/api';
import { api } from './client';

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput extends LoginInput {
  name: string;
}

export async function login(input: LoginInput): Promise<AuthSession> {
  const response = await api.post<ApiSuccess<AuthSession>>('/api/auth/login', input);
  tokenStore.set(response.data.data.accessToken);
  return response.data.data;
}

export async function register(input: RegisterInput): Promise<AuthSession> {
  const response = await api.post<ApiSuccess<AuthSession>>('/api/auth/register', input);
  tokenStore.set(response.data.data.accessToken);
  return response.data.data;
}

export async function logout(): Promise<void> {
  try {
    await api.post('/api/auth/logout');
  } finally {
    // The token is dropped locally even if the server could not be reached.
    tokenStore.set(null);
  }
}