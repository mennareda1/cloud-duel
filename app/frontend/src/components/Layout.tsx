import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { onRequest, type RequestInfo } from '../api';
import { homeFor, useAuth } from '../auth';
import { ConnectionBanner, Toaster } from './Feedback';
import { BrandMark } from './Brand';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  return (
    <div className="app">
      <header className="topbar">
        <Link to={user ? homeFor(user.role) : '/'} className="brand" aria-label="CloudDuel home">
          <BrandMark className="brand-mark" />
          <span>
            Cloud<em>Duel</em>
          </span>
        </Link>
        <ServedBy />
        <nav className="nav" aria-label="Main">
          {user && (
            <NavLink to={homeFor(user.role)} end className="nav-link">
              {user.role === 'lecturer' ? 'My polls' : 'Join'}
            </NavLink>
          )}
          <NavLink to="/dashboard" className="nav-link">
            Dashboard
          </NavLink>
        </nav>
        {user && (
          <div className="userbox">
            <span className="avatar" aria-hidden="true">
              {initials(user.name)}
            </span>
            <span className="user-meta">
              <span className="user-name">{user.name}</span>
              <span className="role-tag">{user.role}</span>
            </span>
            <button type="button" className="btn btn-quiet" onClick={logout}>
              Log out
            </button>
          </div>
        )}
      </header>
      <ConnectionBanner />
      <main className="content">{children}</main>
      <Toaster />
      <footer className="footer">CloudDuel · one app, two clouds, one edge router</footer>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase() || '?';
}

/** Shows which cloud answered the most recent API request, and how fast. */
function ServedBy() {
  const [last, setLast] = useState<RequestInfo | null>(null);
  useEffect(() => onRequest(setLast), []);
  if (!last) return <span className="served-by" />;
  const provider = last.provider ?? 'unknown';
  return (
    <span className="served-by" title={`${last.method} ${last.path} → ${last.status} in ${last.ms} ms`}>
      Served by
      <strong className={`provider provider-${provider}`}>
        {/* key on the request time so the dot pulses once per request */}
        <span key={last.at} className="provider-dot ping" aria-hidden="true" />
        {provider}
      </strong>
      <span className="latency">{last.ms} ms</span>
    </span>
  );
}
