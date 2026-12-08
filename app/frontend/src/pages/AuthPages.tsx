import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import type { Role } from '../api';
import { homeFor, safeNext, useAuth } from '../auth';
import { ErrorNote } from '../components/common';
import { LotusIllustration } from '../components/Lotus';

function useAfterLogin() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  return {
    next,
    go: (role: Role) => navigate(next ?? homeFor(role), { replace: true }),
  };
}

export function LoginPage() {
  const { user, login } = useAuth();
  const { next, go } = useAfterLogin();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next ?? homeFor(user.role)} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      go((await login(email, password)).role);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <p className="eyebrow">Welcome back</p>
      <h1>Log in</h1>
      {next?.startsWith('/join/') && <p className="muted">Log in to join the poll.</p>}
      <form onSubmit={submit} className="form">
        <label>
          Email
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Password
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <ErrorNote error={error} />
        <button className="btn btn-primary btn-lg" disabled={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" /> Logging in…</> : 'Log in'}
        </button>
      </form>
      <p className="muted auth-switch">
        No account? <Link to={`/register${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Register</Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { user, register } = useAuth();
  const { next, go } = useAfterLogin();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Someone arriving from a QR code is almost certainly a student.
  const [role, setRole] = useState<Role>(next?.startsWith('/join/') ? 'student' : 'lecturer');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next ?? homeFor(user.role)} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      go((await register({ name, email, password, role })).role);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <p className="eyebrow">Get started</p>
      <h1>Create an account</h1>
      <p className="muted">Lecturers run live polls; students join with a code or QR.</p>
      <form onSubmit={submit} className="form">
        <fieldset className="role-picker">
          <legend>I am a</legend>
          {(['lecturer', 'student'] as const).map((r) => (
            <label key={r} className={`role-option ${role === r ? 'selected' : ''}`}>
              <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} />
              {r === 'lecturer' ? 'Lecturer' : 'Student'}
            </label>
          ))}
        </fieldset>
        <label>
          Name
          <input autoComplete="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Email
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          <span>
            Password <span className="muted">(at least 8 characters)</span>
          </span>
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <ErrorNote error={error} />
        <button className="btn btn-primary btn-lg" disabled={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" /> Creating account…</> : 'Create account'}
        </button>
      </form>
      <p className="muted auth-switch">
        Already registered? <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Log in</Link>
      </p>
    </AuthShell>
  );
}

/** Two-panel frame for the sign-in pages: a dusk-pond panel beside the form. */
function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-hero">
        <div>
          <p className="eyebrow">
            Live classroom polling
          </p>
          <h2>
            Ask a question. <em>Watch the room answer.</em>
          </h2>
        </div>
        <LotusIllustration className="hero-lotus" />
        <ul className="hero-points">
          <li>Join with a six-letter code or a QR scan</li>
          <li>Runs on AWS and Azure side by side</li>
          <li>Keeps working if one cloud goes down</li>
        </ul>
      </aside>
      <div className="auth-card">{children}</div>
    </div>
  );
}
