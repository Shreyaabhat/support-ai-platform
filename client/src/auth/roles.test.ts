import { describe, expect, it } from 'vitest';
import type { Role } from '../types/api';
import { homePathFor, resolvePostLoginPath } from './roles';

describe('homePathFor', () => {
  it.each([
    ['CUSTOMER', '/customer'],
    ['AGENT', '/agent'],
    ['ADMIN', '/admin'],
  ] as Array<[Role, string]>)('sends a %s to %s', (role, expected) => {
    expect(homePathFor(role)).toBe(expected);
  });
});

describe('resolvePostLoginPath', () => {
  const cases: Array<[string, unknown, Role, string]> = [
    ['no previous page', undefined, 'CUSTOMER', '/customer'],
    ['a page the role may open', '/customer/tickets/42', 'CUSTOMER', '/customer/tickets/42'],
    ['a page with a query string', '/customer?status=OPEN', 'CUSTOMER', '/customer?status=OPEN'],
    ['a page that belongs to another role', '/admin', 'CUSTOMER', '/customer'],
    ['an agent who tried an admin page', '/admin/users', 'AGENT', '/agent'],
    ['a lookalike prefix', '/customers', 'CUSTOMER', '/customer'],
    ['a protocol-relative address', '//evil.example/customer', 'CUSTOMER', '/customer'],
    ['an absolute address', 'https://evil.example/customer', 'CUSTOMER', '/customer'],
    ['a value that is not text', 42, 'ADMIN', '/admin'],
    ['the login page itself', '/login', 'ADMIN', '/admin'],
  ];

  it.each(cases)('handles %s', (_label, from, role, expected) => {
    expect(resolvePostLoginPath(from, role)).toBe(expected);
  });
});