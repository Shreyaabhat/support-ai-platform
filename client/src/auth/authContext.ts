import { createContext } from 'react';
import type { LoginInput, RegisterInput } from '../api/authApi';
import type { User } from '../types/api';

export interface AuthContextValue {
  user: User | null;
  login: (input: LoginInput) => Promise<User>;
  register: (input: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);