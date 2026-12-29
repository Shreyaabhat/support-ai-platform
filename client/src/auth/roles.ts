import type { Role } from '../types/api';

export const ROLE_HOME: Record<Role, string> = {
  CUSTOMER: '/customer',
  AGENT: '/agent',
  ADMIN: '/admin',
};

export const ROLE_LABEL: Record<Role, string> = {
  CUSTOMER: 'Customer',
  AGENT: 'Support agent',
  ADMIN: 'Administrator',
};

export function homePathFor(role: Role): string {
  return ROLE_HOME[role];
}

// Where to go after logging in: back to the page the user was trying to open, but only if
// their role may open it. Anything else (odd values, other roles' pages, external-looking
// addresses) goes to the role's home page.
export function resolvePostLoginPath(from: unknown, role: Role): string {
  const home = ROLE_HOME[role];
  if (typeof from !== 'string') return home;
  const path = from.split(/[?#]/)[0];
  return path === home || path.startsWith(`${home}/`) ? from : home;
}