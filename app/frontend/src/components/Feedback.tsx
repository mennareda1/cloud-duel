import { useEffect, useState } from 'react';
import { getConnectionState, onConnectionChange, type ConnectionState } from '../api';

/* ---------- toasts: short confirmations such as "Vote counted" ---------- */

export type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}
let nextId = 1;
const toastListeners = new Set<(t: Toast) => void>();

/** Show a short message in the corner. Screen readers announce it too. */
export function toast(message: string, kind: ToastKind = 'success'): void {
  const t = { id: nextId++, kind, message };
  toastListeners.forEach((l) => l(t));
}

export function Toaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    const add = (t: Toast) => {
      setToasts((list) => [...list.slice(-2), t]);
      setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), 3200);
    };
    toastListeners.add(add);
    return () => void toastListeners.delete(add);
  }, []);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-icon" aria-hidden="true">
            {t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : 'i'}
          </span>
          {t.message}
        </div>
      ))}
    </div>
  );
}

/* ---------- connection banner ---------- */

type BannerState = 'hidden' | 'offline' | 'reconnecting' | 'restored';

/**
 * A slim banner under the header when the app cannot reach the servers.
 * It disappears by itself when requests succeed again; no reload needed.
 * Pages keep showing the last data they received in the meantime.
 */
export function ConnectionBanner() {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [conn, setConn] = useState<ConnectionState>(getConnectionState);
  const [state, setState] = useState<BannerState>('hidden');

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const off = onConnectionChange(setConn);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      off();
    };
  }, []);

  useEffect(() => {
    if (!online) return setState('offline');
    if (conn === 'trouble') return setState('reconnecting');
    // back to normal: say so briefly, but only if we had shown a problem
    setState((prev) => (prev === 'hidden' ? 'hidden' : 'restored'));
    const t = setTimeout(() => setState((prev) => (prev === 'restored' ? 'hidden' : prev)), 2500);
    return () => clearTimeout(t);
  }, [online, conn]);

  if (state === 'hidden') return <div className="conn-banner-slot" aria-live="polite" />;
  return (
    <div className="conn-banner-slot" aria-live="polite">
      <div className={`conn-banner conn-${state}`}>
        {state === 'restored' ? (
          <span className="conn-dot ok" aria-hidden="true" />
        ) : (
          <span className="spinner" aria-hidden="true" />
        )}
        {state === 'offline' && <span>You are offline. We will reconnect as soon as you are back.</span>}
        {state === 'reconnecting' && <span>Connection lost. Reconnecting automatically…</span>}
        {state === 'restored' && <span>Back online.</span>}
      </div>
    </div>
  );
}
