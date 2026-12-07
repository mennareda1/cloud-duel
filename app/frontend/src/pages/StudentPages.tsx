import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { ErrorNote, StatusBadge } from '../components/common';
import { ResultsChart } from '../components/ResultsChart';
import { usePolling } from '../usePolling';

export function StudentHome() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    navigate(`/join/${encodeURIComponent(code.trim().toUpperCase())}`);
  }

  return (
    <section className="card narrow">
      <h1>Join a poll</h1>
      <p className="muted">Enter the 6-character code your lecturer shows, or scan their QR code.</p>
      <form onSubmit={submit} className="form">
        <input
          className="code-input"
          aria-label="Poll code"
          required
          minLength={6}
          maxLength={6}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABC123"
        />
        <button className="btn btn-primary">Join</button>
      </form>
    </section>
  );
}

/** /join/:code — reached by typing a code or scanning a QR code. */
export function JoinPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    api.join(code).then((poll) => navigate(`/poll/${poll.id}`, { replace: true }), setError);
  }, [code, navigate]);

  if (!error) return <p className="muted">Joining poll {code}…</p>;
  return (
    <section className="card narrow">
      <h1>Could not join</h1>
      <ErrorNote error={error} />
      <Link to="/student" className="btn">
        Try another code
      </Link>
    </section>
  );
}

export function StudentPollPage() {
  const { id = '' } = useParams();
  const live = usePolling(() => api.results(id), 2000, id);
  const [pending, setPending] = useState<string | null>(null);
  const [voteError, setVoteError] = useState<string | null>(null);

  const results = live.data;
  if (!results) {
    return live.error ? <ErrorNote error={live.error} /> : <p className="muted">Loading…</p>;
  }

  async function vote(optionId: string) {
    setPending(optionId);
    setVoteError(null);
    try {
      await api.vote(id, optionId);
      live.refresh();
    } catch (err) {
      setVoteError((err as Error).message);
    } finally {
      setPending(null);
    }
  }

  const isOpen = results.status === 'open';
  const showResults = results.myVote !== null || !isOpen; // show after voting, so early results don't sway votes

  return (
    <div className="stack narrow">
      <section className="card">
        <div className="poll-header">
          <h1>{results.question}</h1>
          <StatusBadge status={results.status} />
        </div>
        {isOpen ? (
          <p className="muted">{results.myVote ? 'You can change your vote while the poll is open.' : 'Choose one option.'}</p>
        ) : (
          <p className="muted">This poll is closed. Voting has ended.</p>
        )}
        <div className="vote-options" role="group" aria-label="Options">
          {results.options.map((o) => {
            const chosen = results.myVote === o.id;
            return (
              <button
                key={o.id}
                type="button"
                className={`vote-option ${chosen ? 'chosen' : ''}`}
                aria-pressed={chosen}
                disabled={!isOpen || pending !== null}
                onClick={() => vote(o.id)}
              >
                <span>{o.text}</span>
                {chosen && <span className="mine-tag">✓ Your vote</span>}
                {pending === o.id && <span className="muted">Sending…</span>}
              </button>
            );
          })}
        </div>
        <ErrorNote error={voteError} />
      </section>

      {showResults && (
        <section className="card">
          <h2>Results</h2>
          <ResultsChart results={results} />
          {live.error && <p className="warn-text small">Connection problem, retrying…</p>}
        </section>
      )}
    </div>
  );
}
