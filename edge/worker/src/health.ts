import type { HealthEvent, ProviderConfig, ProviderHealth } from './types.js';

const MAX_EVENTS = 30;

/**
 * Remembers whether each provider is healthy. A provider goes "down" after
 * `unhealthyAfter` consecutive failures (from health checks or real requests)
 * and comes back "up" after one success.
 */
export class HealthTracker {
  private readonly state = new Map<string, ProviderHealth>();
  private readonly events: HealthEvent[] = [];

  constructor(
    names: string[],
    private readonly unhealthyAfter: number,
    private readonly now: () => number,
  ) {
    for (const name of names) {
      this.state.set(name, {
        name,
        healthy: true, // optimistic until the first check says otherwise
        consecutiveFailures: 0,
        lastCheckAt: null,
        lastCheckLatencyMs: null,
        lastError: null,
        lastChangeAt: null,
      });
    }
  }

  isHealthy(name: string): boolean {
    return this.state.get(name)?.healthy ?? false;
  }

  recordSuccess(name: string, check?: { latencyMs: number }): void {
    const s = this.state.get(name);
    if (!s) return;
    if (check) {
      s.lastCheckAt = this.now();
      s.lastCheckLatencyMs = check.latencyMs;
    }
    s.consecutiveFailures = 0;
    s.lastError = null;
    if (!s.healthy) this.change(s, true, check ? 'health check passed' : 'request succeeded');
  }

  recordFailure(name: string, reason: string, isCheck: boolean): void {
    const s = this.state.get(name);
    if (!s) return;
    if (isCheck) {
      s.lastCheckAt = this.now();
      s.lastCheckLatencyMs = null;
    }
    s.consecutiveFailures++;
    s.lastError = reason;
    if (s.healthy && s.consecutiveFailures >= this.unhealthyAfter) this.change(s, false, reason);
  }

  /**
   * Take over the health state decided elsewhere (the shared Durable Object
   * on Cloudflare). No events are added: the shared state already has them.
   */
  adopt(providers: ProviderHealth[]): void {
    for (const p of providers) {
      if (this.state.has(p.name)) this.state.set(p.name, { ...p });
    }
  }

  snapshot(): { providers: ProviderHealth[]; events: HealthEvent[] } {
    return {
      providers: [...this.state.values()].map((s) => ({ ...s })),
      events: [...this.events].reverse(), // newest first
    };
  }

  private change(s: ProviderHealth, healthy: boolean, reason: string): void {
    s.healthy = healthy;
    s.lastChangeAt = this.now();
    this.events.push({ at: s.lastChangeAt, provider: s.name, change: healthy ? 'up' : 'down', reason });
    if (this.events.length > MAX_EVENTS) this.events.shift();
  }
}

/** Call GET {baseUrl}/api/health; healthy only if it answers 200 with status "ok". */
export async function checkProvider(
  fetchFn: typeof fetch,
  provider: ProviderConfig,
  timeoutMs: number,
  now: () => number,
): Promise<{ ok: true; latencyMs: number } | { ok: false; reason: string }> {
  const started = now();
  try {
    const res = await fetchFn(`${provider.baseUrl}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = (await res.json().catch(() => null)) as { status?: string } | null;
    if (res.status === 200 && body?.status === 'ok') return { ok: true, latencyMs: now() - started };
    return { ok: false, reason: `health returned ${res.status}${body?.status ? ` (${body.status})` : ''}` };
  } catch (err) {
    return { ok: false, reason: describeError(err) };
  }
}

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'timed out';
    const cause = (err as { cause?: { code?: string } }).cause;
    return cause?.code ? `connection failed (${cause.code})` : err.message;
  }
  return String(err);
}
