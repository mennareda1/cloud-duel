import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import type { Role } from '../api';
import { homeFor, safeNext, useAuth } from '../auth';
import { ErrorNote } from '../components/common';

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
    <div className="auth-card card">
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
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="muted">
        No account? <Link to={`/register${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Register</Link>
      </p>
    </div>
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
    <div className="auth-card card">
      <h1>Create an account</h1>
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
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p className="muted">
        Already registered? <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Log in</Link>
      </p>
    </div>
  );
}
