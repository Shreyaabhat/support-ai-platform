import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { getApiErrorMessage, getFieldErrors } from './errors';

function errorWith(status: number, data: unknown) {
  const response = {
    status,
    data,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
  } satisfies AxiosResponse;
  return new AxiosError('failed', AxiosError.ERR_BAD_REQUEST, undefined, null, response);
}

describe('getApiErrorMessage', () => {
  it('uses the message sent by the API', () => {
    const error = errorWith(409, { status: 'error', message: 'An account with this email already exists' });
    expect(getApiErrorMessage(error)).toBe('An account with this email already exists');
  });

  it('explains a network failure', () => {
    const error = new AxiosError('Network Error', AxiosError.ERR_NETWORK);
    expect(getApiErrorMessage(error)).toContain('Cannot reach the server');
  });

  it('falls back when the response body has no message', () => {
    expect(getApiErrorMessage(errorWith(500, '<html>Bad gateway</html>'))).toBe(
      'Something went wrong. Please try again.',
    );
  });

  it('falls back for errors that did not come from the API, and accepts a custom fallback', () => {
    expect(getApiErrorMessage(new Error('boom'))).toBe('Something went wrong. Please try again.');
    expect(getApiErrorMessage('boom', 'Could not save')).toBe('Could not save');
  });
});

describe('getFieldErrors', () => {
  it('returns the per-field problems of a validation error', () => {
    const error = errorWith(400, {
      status: 'error',
      message: 'Validation failed',
      errors: { email: ['Enter a valid email address'] },
    });
    expect(getFieldErrors(error)).toEqual({ email: ['Enter a valid email address'] });
  });

  it('returns an empty object when there are none', () => {
    expect(getFieldErrors(errorWith(409, { status: 'error', message: 'Conflict' }))).toEqual({});
    expect(getFieldErrors(new Error('boom'))).toEqual({});
  });
});