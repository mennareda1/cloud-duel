import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type PollResults } from '../api';
import { ErrorNote, ErrorState, PollSkeleton, Skeleton, StatusBadge, timeAgo } from '../components/common';
import { toast } from '../components/Feedback';
import { QrCode } from '../components/QrCode';
import { ResultsChart } from '../components/ResultsChart';
import { usePolling } from '../usePolling';

const MAX_OPTIONS = 10;

export function LecturerHome() {
  // polled slowly (10 s) so status changes made in another tab show up too
  const polls = usePolling(api.listPolls, 10_000, 'polls');

  return (
    <div className="stack">
      <div className="page-head">
        <p className="eyebrow">Lecturer</p>
        <h1>Your polls</h1>
        <p className="muted">Create a question, open it, and share the code or QR with your class.</p>
      </div>
      <div className="two-col">
        <CreatePollForm />
        <section className="card">
          <h2>All polls</h2>
          {polls.data === null &&
            (polls.error ? (
              <ErrorState error={polls.error} onRetry={polls.refresh} />
            ) : (
              <div className="poll-list" aria-busy="true" aria-label="Loading polls">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} height="3.4rem" radius="10px" />
                ))}
              </div>
            ))}
          {polls.data?.length === 0 && (
            <div className="empty-state">
              <p className="empty-title">No polls yet</p>
              <p className="muted">Your first poll will appear here.</p>
            </div>
          )}
          {polls.data && polls.data.length > 0 && (
            <ul className="poll-list">
              {polls.data.map((p) => (
                <li key={p.id}>
                  <Link to={`/lecturer/polls/${p.id}`} className="poll-link">
                    <span className="poll-question">
                      {p.question}
                      <span className="muted small poll-sub">
                        {p.options.length} options · created {new Date(p.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="poll-meta">
                      <code className="code-chip">{p.code}</code> <StatusBadge status={p.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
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
      toast('Poll created');
      navigate(`/lecturer/polls/${poll.id}`);
    } catch (err) {
      // the form keeps everything that was typed, so trying again is one click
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
              <span className="vote-letter" aria-hidden="true">
                {String.fromCharCode(65 + i)}
              </span>
              <input
                aria-label={`Option ${i + 1}`}
                maxLength={120}
                value={o}
                onChange={(e) => setOption(i, e.target.value)}
                placeholder={`Option ${i + 1}`}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={`Remove option ${i + 1}`}
                  title="Remove option"
                  onClick={() => setOptions((opts) => opts.filter((_, j) => j !== i))}
                >
                  ×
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
        <button className="btn btn-primary btn-lg" disabled={busy}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" /> Creating…
            </>
          ) : (
            'Create poll'
          )}
        </button>
      </form>
    </section>
  );
}

function CopyButton({ text }: { text: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast('Join link copied');
    } catch {
      window.prompt('Copy this link:', text); // clipboard blocked (e.g. plain http on another device)
    }
  }
  return (
    <button type="button" className="btn btn-quiet" onClick={copy}>
      Copy join link
    </button>
  );
}

export function LecturerPollPage() {
  const { id = '' } = useParams();
  const live = usePolling(() => api.results(id), 2000, id);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [, tick] = useState(0);

  // re-render every second so "updated Xs ago" stays current
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const results = live.data;
  if (!results) {
    return live.error ? <ErrorState error={live.error} onRetry={live.refresh} /> : <PollSkeleton />;
  }

  const joinUrl = `${window.location.origin}/join/${results.code}`;

  async function changeStatus(status: 'open' | 'closed') {
    setBusy(true);
    setActionError(null);
    try {
      await api.setStatus(id, status);
      toast(status === 'open' ? 'Poll is live, students can vote' : 'Poll closed');
      live.refresh();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <p className="back-link">
        <Link to="/lecturer">← All polls</Link>
      </p>
      <section className="card poll-hero">
        <div className="poll-hero-text">
          <StatusBadge status={results.status} />
          <h1 className="poll-title">{results.question}</h1>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => setPresenting(true)} disabled={results.status === 'draft'} title={results.status === 'draft' ? 'Open the poll first' : 'Show the code full-screen'}>
            ⛶ Present
          </button>
          {results.status !== 'open' && (
            <button className="btn btn-primary" disabled={busy} onClick={() => changeStatus('open')}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              {results.status === 'draft' ? 'Open poll' : 'Reopen poll'}
            </button>
          )}
          {results.status === 'open' && (
            <button className="btn" disabled={busy} onClick={() => changeStatus('closed')}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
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
            <p className="muted">
              Scan the QR code or enter the code at <strong>{window.location.host}</strong>
            </p>
          )}
          <div className="join-code" aria-label="Join code">
            {results.code}
          </div>
          <QrCode text={joinUrl} />
          <CopyButton text={joinUrl} />
        </section>

        <section className="card">
          <div className="results-head">
            <h2>Live results</h2>
            <div className="vote-total">
              <span className="vote-total-num">{results.totalVotes}</span>
              <span className="muted small">{results.totalVotes === 1 ? 'vote' : 'votes'}</span>
            </div>
          </div>
          <ResultsChart results={results} showTotal={false} />
          <p className="muted small live-line">
            <span className={`live-dot ${live.error ? 'stale' : ''}`} aria-hidden="true" />
            {live.error ? 'Reconnecting… showing the last results' : `Live · updated ${timeAgo(live.updatedAt)}`}
          </p>
        </section>
      </div>

      {presenting && <PresentView results={results} joinUrl={joinUrl} onClose={() => setPresenting(false)} />}
    </div>
  );
}

/** Full-screen view for a projector: huge code and QR, live vote count. Esc closes it. */
function PresentView({ results, joinUrl, onClose }: { results: PollResults; joinUrl: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // the parent re-renders every second; keep the latest onClose without re-running the effect
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.requestFullscreen?.().catch(() => {}); // the overlay works without real full-screen too
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    const onFs = () => !document.fullscreenElement && closeRef.current();
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  return (
    <div className="present" ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Presentation view">
      <button type="button" className="btn present-close" onClick={onClose}>
        Close (Esc)
      </button>
      <div className="present-grid">
        <div className="present-text">
          <StatusBadge status={results.status} />
          <h1>{results.question}</h1>
          <p className="present-hint">Join at {window.location.host}</p>
          <div className="present-code">{results.code}</div>
          <p className="present-count">
            <strong>{results.totalVotes}</strong> {results.totalVotes === 1 ? 'vote' : 'votes'} so far
          </p>
        </div>
        <QrCode text={joinUrl} size={360} />
      </div>
    </div>
  );
}
