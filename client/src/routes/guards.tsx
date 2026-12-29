import { Navigate, Outlet, useLocation } from 'react-router';
import { homePathFor, resolvePostLoginPath } from '../auth/roles';
import { useAuth } from '../auth/useAuth';
import type { Role } from '../types/api';

// Pages that need a login. Remembers where the user was going.
export function RequireAuth() {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  return <Outlet />;
}

// Pages for specific roles. A user with another role is sent to their own area.
// This only improves the experience. The API enforces the real permissions.
export function RequireRole({ allow }: { allow: readonly Role[] }) {
  const { user } = useAuth();

  if (!user) return <Navigate to="/login" replace />;
  if (!allow.includes(user.role)) return <Navigate to={homePathFor(user.role)} replace />;
  return <Outlet />;
}

// Pages for logged-out visitors (the login page). Logged-in users are sent onwards,
// back to where they were going if their role may open it.
export function GuestOnly() {
  const { user } = useAuth();
  const location = useLocation();

  if (user) {
    const from = (location.state as { from?: unknown } | null)?.from;
    return <Navigate to={resolvePostLoginPath(from, user.role)} replace />;
  }
  return <Outlet />;
}

// The address "/" sends everyone to the right place.
export function RootRedirect() {
  const { user } = useAuth();
  return <Navigate to={user ? homePathFor(user.role) : '/login'} replace />;
}