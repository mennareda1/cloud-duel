import { useCallback, useEffect, useRef, useState } from 'react';

export interface Polled<T> {
  data: T | null;
  error: Error | null;
  /** When the last successful response arrived. */
  updatedAt: number | null;
  refresh: () => void;
}

/**
 * Load data now and again every `intervalMs` (2 s for live results).
 * - waits for each response before scheduling the next, so requests never pile up
 * - pauses while the browser tab is hidden, to save requests and free-tier quota
 * - keeps showing the last good data if one request fails
 * - backs off gently while requests fail (4 s, then every 5 s) and retries at
 *   once when the browser reports it is back online
 */
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, key: string): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const runRef = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let again = false; // refresh requested while a request was running
    let failures = 0;
    setData(null);
    setError(null);

    const run = async (): Promise<void> => {
      if (inFlight) {
        again = true;
        return;
      }
      clearTimeout(timer);
      inFlight = true;
      if (!document.hidden) {
        try {
          const result = await fetcherRef.current();
          if (!cancelled) {
            failures = 0;
            setData(result);
            setError(null);
            setUpdatedAt(Date.now());
          }
        } catch (err) {
          failures++;
          if (!cancelled) setError(err instanceof Error ? err : new Error(String(err)));
        }
      }
      inFlight = false;
      if (cancelled) return;
      if (again) {
        again = false;
        return run();
      }
      timer = setTimeout(run, failures === 0 ? intervalMs : Math.min(intervalMs * 2 ** failures, 5000));
    };
    runRef.current = () => void run();

    const onVisible = () => !document.hidden && void run();
    const onOnline = () => void run();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    void run();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [key, intervalMs]);

  const refresh = useCallback(() => runRef.current(), []);
  return { data, error, updatedAt, refresh };
}
