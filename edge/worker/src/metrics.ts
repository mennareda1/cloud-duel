import type { ProviderStats, TimelineBucket } from './types.js';

const MAX_SAMPLES = 500; // latency samples kept per provider for percentiles

interface Bucket {
  t: number;
  requests: Map<string, number>;
  latencySum: Map<string, number>; // successful requests only
  latencyCount: Map<string, number>;
  errors: number;
}

/**
 * In-memory request metrics: totals, latency percentiles and a timeline in
 * fixed-size buckets (10 s each, last 10 minutes).
 *
 * Note for Phase 5: a Cloudflare Worker may run in many places at once, each
 * with its own memory, so production will need a shared store (e.g. a
 * Durable Object). This class keeps the same interface for that change.
 */
export class Metrics {
  private readonly totals = new Map<string, { requests: number; errors: number; samples: number[] }>();
  private readonly buckets: Bucket[] = [];
  retries = 0;
  unrouted = 0; // requests no provider could answer
  lastServed: { provider: string; at: number } | null = null;

  constructor(
    private readonly now: () => number,
    readonly bucketMs = 10_000,
    private readonly maxBuckets = 60,
  ) {}

  /**
   * Response times are recorded for successful requests only: a failed
   * attempt's time (e.g. a 5 s timeout) measures the outage, not the
   * provider's speed, and is already counted as an error.
   */
  record(provider: string, ms: number, ok: boolean, at = this.now()): void {
    const t = this.totals.get(provider) ?? { requests: 0, errors: 0, samples: [] };
    t.requests++;
    const b = this.bucketFor(at);
    b.requests.set(provider, (b.requests.get(provider) ?? 0) + 1);

    if (ok) {
      t.samples.push(ms);
      if (t.samples.length > MAX_SAMPLES) t.samples.shift();
      b.latencySum.set(provider, (b.latencySum.get(provider) ?? 0) + ms);
      b.latencyCount.set(provider, (b.latencyCount.get(provider) ?? 0) + 1);
      if (!this.lastServed || at >= this.lastServed.at) this.lastServed = { provider, at };
    } else {
      t.errors++;
      b.errors++;
    }
    this.totals.set(provider, t);
  }

  stats(provider: string): ProviderStats {
    const t = this.totals.get(provider);
    if (!t || t.samples.length === 0) return { requests: t?.requests ?? 0, errors: t?.errors ?? 0, avgMs: null, p50Ms: null, p95Ms: null };
    const sorted = [...t.samples].sort((a, b) => a - b);
    return {
      requests: t.requests,
      errors: t.errors,
      avgMs: Math.round(sorted.reduce((s, v) => s + v, 0) / sorted.length),
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
    };
  }

  /** Timeline with empty buckets filled in, oldest first. */
  timeline(providers: string[]): TimelineBucket[] {
    const end = Math.floor(this.now() / this.bucketMs) * this.bucketMs;
    const byTime = new Map(this.buckets.map((b) => [b.t, b]));
    const out: TimelineBucket[] = [];
    for (let i = this.maxBuckets - 1; i >= 0; i--) {
      const t = end - i * this.bucketMs;
      const b = byTime.get(t);
      const requests: Record<string, number> = {};
      const avgMs: Record<string, number | null> = {};
      for (const p of providers) {
        requests[p] = b?.requests.get(p) ?? 0;
        const ok = b?.latencyCount.get(p) ?? 0;
        avgMs[p] = ok > 0 ? Math.round((b!.latencySum.get(p) ?? 0) / ok) : null;
      }
      out.push({ t, requests, errors: b?.errors ?? 0, avgMs });
    }
    return out;
  }

  /**
   * The bucket for time `at`. Usually the newest one; on Cloudflare,
   * observations arrive in batches a few seconds late, so they may belong
   * to an earlier bucket. Buckets are kept sorted by time.
   */
  private bucketFor(at: number): Bucket {
    const t = Math.floor(at / this.bucketMs) * this.bucketMs;
    const existing = this.buckets.find((x) => x.t === t);
    if (existing) return existing;
    const b: Bucket = { t, requests: new Map(), latencySum: new Map(), latencyCount: new Map(), errors: 0 };
    const index = this.buckets.findIndex((x) => x.t > t);
    if (index === -1) this.buckets.push(b);
    else this.buckets.splice(index, 0, b);
    while (this.buckets.length > this.maxBuckets) this.buckets.shift();
    return b;
  }
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)]!);
}
