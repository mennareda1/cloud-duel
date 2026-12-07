import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { onRequest, type RequestInfo } from '../api';
import { homeFor, useAuth } from '../auth';

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  return (
    <div className="app">
      <header className="topbar">
        <Link to={user ? homeFor(user.role) : '/'} className="brand">
          <span className="brand-mark" aria-hidden="true" />
          CloudDuel
        </Link>
        <ServedBy />
        <Link to="/dashboard" className="nav-link">
          Dashboard
        </Link>
        {user && (
          <div className="userbox">
            <span className="user-name">{user.name}</span>
            <span className="role-tag">{user.role}</span>
            <button type="button" className="btn btn-quiet" onClick={logout}>
              Log out
            </button>
          </div>
        )}
      </header>
      <main className="content">{children}</main>
    </div>
  );
}

/** Shows which cloud answered the most recent API request, and how fast. */
function ServedBy() {
  const [last, setLast] = useState<RequestInfo | null>(null);
  useEffect(() => onRequest(setLast), []);
  if (!last) return <span className="served-by" />;
  const provider = last.provider ?? 'unknown';
  return (
    <span className="served-by" title={`${last.method} ${last.path} → ${last.status} in ${last.ms} ms`}>
      Served by <strong className={`provider provider-${provider}`}>{provider}</strong>
      <span className="muted"> · {last.ms} ms</span>
    </span>
  );
}
