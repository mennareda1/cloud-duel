import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { api, setUnauthorizedHandler, tokenStore, type AuthResult, type PublicUser, type Role } from './api';

const USER_KEY = 'cloudduel.user';

interface AuthState {
  user: PublicUser | null;
  login: (email: string, password: string) => Promise<PublicUser>;
  register: (input: { email: string; password: string; name: string; role: Role }) => Promise<PublicUser>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

function loadUser(): PublicUser | null {
  if (!tokenStore.get()) return null;
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as PublicUser | null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(loadUser);

  const logout = useCallback(() => {
    tokenStore.set(null);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);

  const accept = useCallback((result: AuthResult) => {
    tokenStore.set(result.token);
    localStorage.setItem(USER_KEY, JSON.stringify(result.user));
    setUser(result.user);
    return result.user;
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout); // expired token -> back to login
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      logout,
      login: async (email, password) => accept(await api.login({ email, password })),
      register: async (input) => accept(await api.register(input)),
    }),
    [user, logout, accept],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Page guard: sends visitors to the login page (and back here afterwards). */
export function RequireAuth({ role, children }: { role?: Role; children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (role && user.role !== role) return <Navigate to={homeFor(user.role)} replace />;
  return <>{children}</>;
}

export function homeFor(role: Role): string {
  return role === 'lecturer' ? '/lecturer' : '/student';
}

/** Only allow redirects to paths on this site (prevents open-redirect tricks). */
export function safeNext(next: string | null): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : null;
}
