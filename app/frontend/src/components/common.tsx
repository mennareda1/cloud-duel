import type { PollStatus } from '@cloudduel/core';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ApiError } from '../api';

const STATUS_TEXT: Record<PollStatus, { icon: string; label: string }> = {
  draft: { icon: '✎', label: 'Draft' },
  open: { icon: '●', label: 'Live' },
  closed: { icon: '■', label: 'Closed' },
};

/** Poll status as icon + word, so it never depends on color alone. */
export function StatusBadge({ status }: { status: PollStatus }) {
  const s = STATUS_TEXT[status];
  return (
    <span className={`badge badge-${status}`}>
      <span aria-hidden="true">{s.icon}</span> {s.label}
    </span>
  );
}

export function ErrorNote({ error }: { error: Error | string | null | undefined }) {
  if (!error) return null;
  return (
    <p className="error-note" role="alert">
      {typeof error === 'string' ? error : error.message}
    </p>
  );
}

/** Plain-language title for an error, so pages never show a bare status code. */
function errorTitle(error: Error): string {
  if (!(error instanceof ApiError)) return 'Something went wrong';
  if (error.status === 0 || error.status >= 502) return 'Connection problem';
  if (error.status === 404) return 'Not found';
  if (error.status === 403) return 'Not allowed';
  return 'Something went wrong';
}

/**
 * Full error state for a page or section that could not load: a clear title,
 * the reason, and a Retry button, instead of a dead end.
 */
export function ErrorState({ error, onRetry, children }: { error: Error; onRetry?: () => void; children?: ReactNode }) {
  const [retrying, setRetrying] = useState(false);
  useEffect(() => setRetrying(false), [error]);
  return (
    <section className="card error-state narrow" role="alert">
      <div className="error-icon" aria-hidden="true">
        !
      </div>
      <h2>{errorTitle(error)}</h2>
      <p className="muted">{error.message}</p>
      <div className="actions">
        {onRetry && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={retrying}
            onClick={() => {
              setRetrying(true);
              onRetry();
            }}
          >
            {retrying ? (
              <>
                <span className="spinner" aria-hidden="true" /> Retrying…
              </>
            ) : (
              'Try again'
            )}
          </button>
        )}
        {children}
      </div>
    </section>
  );
}

/** Grey placeholder shapes shown while data loads (shimmer is off for reduced motion). */
export function Skeleton({ width = '100%', height = '1rem', radius, style }: { width?: string; height?: string; radius?: string; style?: CSSProperties }) {
  return <span className="skeleton" aria-hidden="true" style={{ width, height, borderRadius: radius, ...style }} />;
}

/** Skeleton for a poll page: title, then a few option rows. */
export function PollSkeleton({ rows = 3, narrow = false }: { rows?: number; narrow?: boolean }) {
  return (
    <div className={`stack ${narrow ? 'narrow' : ''}`} aria-busy="true" aria-label="Loading poll">
      <section className="card stack">
        <Skeleton width="60%" height="2rem" />
        <Skeleton width="30%" height="0.9rem" />
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} height="3.2rem" radius="10px" />
        ))}
      </section>
    </div>
  );
}

export function timeAgo(timestamp: number | null): string {
  if (!timestamp) return '';
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 2) return 'just now';
  if (seconds < 90) return `${seconds}s ago`;
  return `${Math.round(seconds / 60)} min ago`;
}
