import axios from 'axios';

// A message that is safe to show to the user.
export function getApiErrorMessage(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (axios.isAxiosError(error)) {
    const message = (error.response?.data as { message?: unknown } | undefined)?.message;
    if (typeof message === 'string') return message;
    if (!error.response) return 'Cannot reach the server. Check your connection and try again.';
  }
  return fallback;
}

// Per-field problems from a 400 validation response, for showing next to form fields.
export function getFieldErrors(error: unknown): Record<string, string[]> {
  if (!axios.isAxiosError(error)) return {};
  const errors = (error.response?.data as { errors?: unknown } | undefined)?.errors;
  if (typeof errors !== 'object' || errors === null) return {};
  return errors as Record<string, string[]>;
}