import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, type PollResults } from '../api';
import { ErrorNote, ErrorState, PollSkeleton, StatusBadge } from '../components/common';
import { toast } from '../components/Feedback';
import { ResultsChart } from '../components/ResultsChart';
import { usePolling } from '../usePolling';

const CODE_LENGTH = 6;

export function StudentHome() {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const ready = code.trim().length === CODE_LENGTH;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (ready) navigate(`/join/${encodeURIComponent(code.trim().toUpperCase())}`);
  }

  return (
    <section className="card narrow join-card">
      <p className="eyebrow">Student</p>
      <h1>Join a poll</h1>
      <p className="muted">Enter the six-character code on your lecturer's screen, or point your phone camera at the QR code.</p>
      <form onSubmit={submit} className="form">
        <input
          className="code-input"
          aria-label="Poll code"
          required
          minLength={CODE_LENGTH}
          maxLength={CODE_LENGTH}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
          placeholder="••••••"
        />
        <button className="btn btn-primary btn-lg" disabled={!ready}>
          Join poll
        </button>
      </form>
    </section>
  );
}

/** /join/:code: reached by typing a code or scanning a QR code. */
export function JoinPage() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setError(null);
    api.join(code).then((poll) => navigate(`/poll/${poll.id}`, { replace: true }), setError);
  }, [code, navigate, attempt]);

  if (!error) {
    return (
      <section className="card narrow center-card" aria-busy="true">
        <span className="spinner spinner-lg" aria-hidden="true" />
        <h1>Joining poll</h1>
        <p className="join-code small-code">{code}</p>
      </section>
    );
  }
  // A wrong code will not fix itself, so only offer "Try again" for connection problems.
  const canRetry = !(error instanceof ApiError) || error.status === 0 || error.status >= 500;
  return (
    <ErrorState error={error} onRetry={canRetry ? () => setAttempt((n) => n + 1) : undefined}>
      <Link to="/student" className="btn">
        Enter another code
      </Link>
    </ErrorState>
  );
}

/**
 * Apply a vote that is on its way to the server, so the screen updates at once.
 * Counts move from the old choice to the new one; the server's next answer replaces this.
 */
function withPendingVote(results: PollResults, optionId: string): PollResults {
  if (results.myVote === optionId) return results;
  const previous = results.myVote;
  return {
    ...results,
    myVote: optionId,
    totalVotes: results.totalVotes + (previous ? 0 : 1),
    options: results.options.map((o) => ({
      ...o,
      votes: o.votes + (o.id === optionId ? 1 : 0) - (o.id === previous ? 1 : 0),
    })),
  };
}

export function StudentPollPage() {
  const { id = '' } = useParams();
  const live = usePolling(() => api.results(id), 2000, id);
  const [optimistic, setOptimistic] = useState<string | null>(null); // option being sent
  const [voteError, setVoteError] = useState<string | null>(null);

  // once the server confirms the vote, its own numbers take over
  useEffect(() => {
    if (optimistic && live.data?.myVote === optimistic) setOptimistic(null);
  }, [live.data, optimistic]);

  if (!live.data) {
    return live.error ? <ErrorState error={live.error} onRetry={live.refresh} /> : <PollSkeleton narrow />;
  }
  const results = optimistic ? withPendingVote(live.data, optimistic) : live.data;

  async function vote(optionId: string) {
    if (optionId === results.myVote) return;
    setOptimistic(optionId);
    setVoteError(null);
    try {
      await api.vote(id, optionId);
      toast(live.data?.myVote ? 'Vote changed' : 'Vote counted');
      live.refresh();
    } catch (err) {
      setOptimistic(null); // roll back to what the server knows
      setVoteError(`Your vote was not saved: ${(err as Error).message}`);
      toast('Vote not saved, please try again', 'error');
    }
  }

  const isOpen = results.status === 'open';
  const showResults = results.myVote !== null || !isOpen; // show after voting, so early results don't sway votes
  const sending = optimistic !== null && live.data.myVote !== optimistic;

  return (
    <div className="stack narrow">
      <section className="card">
        <div className="poll-header">
          <StatusBadge status={results.status} />
          {live.error && <span className="stale-note">Reconnecting… showing last results</span>}
        </div>
        <h1 className="poll-title">{results.question}</h1>
        {isOpen ? (
          <p className="muted">{results.myVote ? 'You can change your vote while the poll is live.' : 'Choose one option.'}</p>
        ) : (
          <p className="muted">This poll is closed. Voting has ended.</p>
        )}
        <div className="vote-options" role="group" aria-label="Options">
          {results.options.map((o, i) => {
            const chosen = results.myVote === o.id;
            return (
              <button
                key={o.id}
                type="button"
                className={`vote-option ${chosen ? 'chosen' : ''}`}
                aria-pressed={chosen}
                disabled={!isOpen || sending}
                onClick={() => vote(o.id)}
              >
                <span className="vote-letter" aria-hidden="true">
                  {String.fromCharCode(65 + i)}
                </span>
                <span className="vote-text">{o.text}</span>
                {chosen &&
                  (sending ? (
                    <span className="mine-tag">
                      <span className="spinner" aria-hidden="true" /> Sending
                    </span>
                  ) : (
                    <span className="mine-tag">✓ Your vote</span>
                  ))}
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
        </section>
      )}
    </div>
  );
}
