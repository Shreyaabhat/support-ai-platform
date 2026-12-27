export type Role = 'CUSTOMER' | 'AGENT' | 'ADMIN';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface AuthSession {
  user: User;
  accessToken: string;
}

// Every successful API response is wrapped like this.
export interface ApiSuccess<T> {
  status: 'success';
  data: T;
}

// Every error response has this shape. Validation errors also include `errors`.
export interface ApiErrorBody {
  status: 'error';
  message: string;
  errors?: Record<string, string[]>;
}