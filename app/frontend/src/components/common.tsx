import type { PollStatus } from '@cloudduel/core';

const STATUS_TEXT: Record<PollStatus, { icon: string; label: string }> = {
  draft: { icon: '✎', label: 'Draft' },
  open: { icon: '●', label: 'Open' },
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

export function timeAgo(timestamp: number | null): string {
  if (!timestamp) return '';
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  return seconds < 2 ? 'just now' : `${seconds}s ago`;
}
