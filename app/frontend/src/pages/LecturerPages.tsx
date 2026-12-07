import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type Poll } from '../api';
import { ErrorNote, StatusBadge, timeAgo } from '../components/common';
import { QrCode } from '../components/QrCode';
import { ResultsChart } from '../components/ResultsChart';
import { usePolling } from '../usePolling';

const MAX_OPTIONS = 10;

export function LecturerHome() {
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    api.listPolls().then(setPolls, setError);
  }, []);

  return (
    <div className="stack">
      <CreatePollForm />
      <section className="card">
        <h2>Your polls</h2>
        <ErrorNote error={error} />
        {polls === null && !error && <p className="muted">Loading…</p>}
        {polls?.length === 0 && <p className="muted">No polls yet. Create one above.</p>}
        {polls && polls.length > 0 && (
          <ul className="poll-list">
            {polls.map((p) => (
              <li key={p.id}>
                <Link to={`/lecturer/polls/${p.id}`} className="poll-link">
                  <span className="poll-question">{p.question}</span>
                  <span className="poll-meta">
                    <code>{p.code}</code> <StatusBadge status={p.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function CreatePollForm() {
  const navigate = useNavigate();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setOption = (i: number, value: string) => setOptions((opts) => opts.map((o, j) => (j === i ? value : o)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const cleaned = options.map((o) => o.trim()).filter(Boolean);
    if (cleaned.length < 2) return setError('Enter at least two options.');
    setBusy(true);
    setError(null);
    try {
      const poll = await api.createPoll({ question, options: cleaned });
      navigate(`/lecturer/polls/${poll.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>New poll</h2>
      <form onSubmit={submit} className="form">
        <label>
          Question
          <input required maxLength={300} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Which cloud will respond faster?" />
        </label>
        <fieldset className="options-editor">
          <legend>Options</legend>
          {options.map((o, i) => (
            <div key={i} className="option-row">
              <input
                aria-label={`Option ${i + 1}`}
                maxLength={120}
                value={o}
                onChange={(e) => setOption(i, e.target.value)}
                placeholder={`Option ${i + 1}`}
              />
              {options.length > 2 && (
                <button type="button" className="btn btn-quiet" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions((opts) => opts.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {options.length < MAX_OPTIONS && (
            <button type="button" className="btn btn-quiet" onClick={() => setOptions((opts) => [...opts, ''])}>
              + Add option
            </button>
          )}
        </fieldset>
        <ErrorNote error={error} />
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create poll'}
        </button>
      </form>
    </section>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link:', text); // clipboard blocked (e.g. plain http on another device)
    }
  }
  return (
    <button type="button" className="btn btn-quiet" onClick={copy} aria-live="polite">
      {copied ? '✓ Link copied' : 'Copy join link'}
    </button>
  );
}

export function LecturerPollPage() {
  const { id = '' } = useParams();
  const live = usePolling(() => api.results(id), 2000, id);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  // re-render every second so "updated Xs ago" stays current
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const results = live.data;
  if (!results) {
    return live.error ? <ErrorNote error={live.error} /> : <p className="muted">Loading…</p>;
  }

  const joinUrl = `${window.location.origin}/join/${results.code}`;

  async function changeStatus(status: 'open' | 'closed') {
    setBusy(true);
    setActionError(null);
    try {
      await api.setStatus(id, status);
      live.refresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <p>
        <Link to="/lecturer">← All polls</Link>
      </p>
      <section className="card poll-header">
        <div>
          <h1>{results.question}</h1>
          <StatusBadge status={results.status} />
        </div>
        <div className="actions">
          {results.status !== 'open' && (
            <button className="btn btn-primary" disabled={busy} onClick={() => changeStatus('open')}>
              {results.status === 'draft' ? 'Open poll' : 'Reopen poll'}
            </button>
          )}
          {results.status === 'open' && (
            <button className="btn" disabled={busy} onClick={() => changeStatus('closed')}>
              Close poll
            </button>
          )}
        </div>
        <ErrorNote error={actionError} />
      </section>

      <div className="two-col">
        <section className="card join-panel">
          <h2>Join</h2>
          {results.status === 'draft' ? (
            <p className="muted">Students can join once you open the poll.</p>
          ) : (
            <p className="muted">Scan the QR code or enter the code at {window.location.host}</p>
          )}
          <div className="join-code" aria-label="Join code">
            {results.code}
          </div>
          <QrCode text={joinUrl} />
          <CopyButton text={joinUrl} />
        </section>

        <section className="card">
          <h2>Live results</h2>
          <ResultsChart results={results} />
          <p className="muted small">
            Updates every 2 seconds · last update {timeAgo(live.updatedAt)}
            {live.error && <span className="warn-text"> · connection problem, retrying</span>}
          </p>
        </section>
      </div>
    </div>
  );
}
