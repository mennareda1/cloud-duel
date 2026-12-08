import { checkProvider, describeError, HealthTracker } from './health.js';
import { Metrics } from './metrics.js';
import type { EdgeConfig, EdgeStatus, Observation, ProviderConfig } from './types.js';

export interface RouterDeps {
  fetch: typeof fetch;
  now: () => number;
  random: () => number; // 0..1, for weighted split; replaceable in tests
  /** Also called with every observation (Cloudflare: forwarded to the shared Durable Object). */
  observe?: (o: Observation) => void;
}

/** Provider overload/outage statuses: count against health and may be retried. */
const OUTAGE_STATUSES = new Set([502, 503, 504]);
/** Hop-by-hop headers that must not be forwarded. */
const DROP_REQUEST_HEADERS = ['host', 'connection', 'content-length', 'keep-alive', 'transfer-encoding', 'cookie'];
/** Affinity cookie: which provider this client is pinned to. Not readable by page scripts. */
export const ROUTE_COOKIE = 'cd_route';
const ROUTE_COOKIE_MAX_AGE = 24 * 60 * 60;

/**
 * The edge router (the future Cloudflare Worker).
 * - /edge/status       -> JSON status for the CloudDuel dashboard
 * - /api/*             -> forwarded to a healthy provider (AWS or Azure)
 *
 * Retry rule: if the chosen provider fails, the request is retried ONCE on
 * the other provider when that is safe:
 * - the connection failed (the request never reached the provider), or
 * - the request is idempotent: GET, a vote (voting twice stores one vote),
 *   or a login (it changes nothing).
 * A timed-out "create poll" is not retried, because it might have succeeded.
 *
 * Session affinity (split mode): each client is pinned to one provider with
 * the cookie "cd_route", so a user always reads their own writes even though
 * the two databases are synced a few seconds apart. The split by weights
 * happens per client (first request), not per request. If the pinned
 * provider is unhealthy, the client is moved and the cookie updated.
 */
export class EdgeRouter {
  readonly health: HealthTracker;
  readonly metrics: Metrics;
  private readonly startedAt: number;

  constructor(
    private readonly config: EdgeConfig,
    private readonly deps: RouterDeps,
  ) {
    if (config.providers.length === 0) throw new Error('EdgeRouter needs at least one provider');
    this.health = new HealthTracker(
      config.providers.map((p) => p.name),
      config.unhealthyAfter,
      deps.now,
    );
    this.metrics = new Metrics(deps.now);
    this.startedAt = deps.now();
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/edge/status' && request.method === 'GET') {
      return json(200, this.status());
    }
    if (!url.pathname.startsWith('/api/')) {
      return json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    return this.forward(request, url);
  }

  /** Check every provider once (run on a timer locally, by a cron trigger on Cloudflare). */
  async runHealthChecks(): Promise<void> {
    await Promise.all(
      this.config.providers.map(async (p) => {
        const result = await checkProvider(this.deps.fetch, p, this.config.healthTimeoutMs, this.deps.now);
        if (result.ok) this.health.recordSuccess(p.name, { latencyMs: result.latencyMs });
        else this.health.recordFailure(p.name, result.reason, true);
      }),
    );
  }

  status(): EdgeStatus {
    const names = this.config.providers.map((p) => p.name);
    const health = this.health.snapshot();
    const providers = health.providers.map((h) => ({ ...h, ...this.metrics.stats(h.name) }));
    return {
      environment: this.config.environment,
      mode: this.config.mode,
      weights: Object.fromEntries(this.config.providers.map((p) => [p.name, p.weight])),
      startedAt: this.startedAt,
      now: this.deps.now(),
      bucketMs: this.metrics.bucketMs,
      providers,
      totals: {
        requests: providers.reduce((s, p) => s + p.requests, 0),
        errors: providers.reduce((s, p) => s + p.errors, 0),
        retries: this.metrics.retries,
        unrouted: this.metrics.unrouted,
      },
      lastServed: this.metrics.lastServed,
      timeline: this.metrics.timeline(names),
      events: health.events,
    };
  }

  /** Apply an observation to this router's health and metrics. */
  ingest(o: Observation): void {
    if (o.type === 'retry') this.metrics.retries++;
    else if (o.type === 'unrouted') this.metrics.unrouted++;
    else {
      if (o.healthy) this.health.recordSuccess(o.provider);
      else this.health.recordFailure(o.provider, o.reason ?? 'request failed', false);
      this.metrics.record(o.provider, o.ms, o.ok, o.at);
    }
  }

  private observe(o: Observation): void {
    this.ingest(o);
    this.deps.observe?.(o);
  }

  /** Providers in the order to try them. Healthy ones first; a healthy pinned provider before all. */
  pickOrder(pinned?: string): ProviderConfig[] {
    const healthy = this.config.providers.filter((p) => this.health.isHealthy(p.name));
    const unhealthy = this.config.providers.filter((p) => !this.health.isHealthy(p.name));
    if (this.config.mode === 'split' && healthy.length > 1) {
      const first = healthy.find((p) => p.name === pinned) ?? weightedPick(healthy, this.deps.random());
      return [first, ...healthy.filter((p) => p !== first), ...unhealthy];
    }
    return [...healthy, ...unhealthy]; // failover: config order = priority order
  }

  private async forward(request: Request, url: URL): Promise<Response> {
    const method = request.method.toUpperCase();
    const body = method === 'GET' || method === 'HEAD' ? undefined : await request.arrayBuffer();
    const headers = new Headers(request.headers);
    for (const h of DROP_REQUEST_HEADERS) headers.delete(h);
    const idempotent =
      method === 'GET' ||
      method === 'HEAD' ||
      url.pathname === '/api/auth/login' ||
      /^\/api\/polls\/[^/]+\/votes$/.test(url.pathname);

    const pinned = this.config.mode === 'split' ? readCookie(request.headers.get('cookie'), ROUTE_COOKIE) : undefined;
    const candidates = this.pickOrder(pinned).slice(0, 2); // first choice + at most one retry
    let lastFailure: Response | null = null;

    for (let attempt = 0; attempt < candidates.length; attempt++) {
      const provider = candidates[attempt]!;
      const canRetry = attempt + 1 < candidates.length;
      const started = this.deps.now();
      try {
        const res = await this.deps.fetch(provider.baseUrl + url.pathname + url.search, {
          method,
          headers,
          ...(body !== undefined && { body }),
          redirect: 'manual',
          signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        });
        const ms = this.deps.now() - started;

        if (OUTAGE_STATUSES.has(res.status)) {
          const at = this.deps.now();
          this.observe({ type: 'attempt', at, provider: provider.name, ms, ok: false, healthy: false, reason: `request returned ${res.status}` });
          if (canRetry && idempotent) {
            this.observe({ type: 'retry', at });
            await res.body?.cancel();
            continue;
          }
          lastFailure = res;
          break;
        }

        // 2xx-4xx are real answers; a 500 is an application bug, not an outage.
        this.observe({ type: 'attempt', at: this.deps.now(), provider: provider.name, ms, ok: res.status < 500, healthy: true });
        const out = withEdgeHeaders(res, provider.name, attempt > 0, ms);
        if (this.config.mode === 'split' && pinned !== provider.name) {
          out.headers.append(
            'set-cookie',
            `${ROUTE_COOKIE}=${provider.name}; Path=/; Max-Age=${ROUTE_COOKIE_MAX_AGE}; Secure; HttpOnly; SameSite=Lax`,
          );
        }
        return out;
      } catch (err) {
        const ms = this.deps.now() - started;
        const reason = describeError(err);
        const at = this.deps.now();
        this.observe({ type: 'attempt', at, provider: provider.name, ms, ok: false, healthy: false, reason });
        const timedOut = reason === 'timed out';
        if (canRetry && (idempotent || !timedOut)) {
          this.observe({ type: 'retry', at });
          continue;
        }
        break;
      }
    }

    this.observe({ type: 'unrouted', at: this.deps.now() });
    if (lastFailure) return withEdgeHeaders(lastFailure, candidates.at(-1)?.name ?? 'none', candidates.length > 1, 0);
    return json(502, {
      error: { code: 'NO_PROVIDER_AVAILABLE', message: 'The service is temporarily unavailable. Please try again.' },
    });
  }
}

function readCookie(header: string | null, name: string): string | undefined {
  for (const part of header?.split(';') ?? []) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

function weightedPick(providers: ProviderConfig[], r: number): ProviderConfig {
  const total = providers.reduce((s, p) => s + Math.max(0, p.weight), 0);
  if (total <= 0) return providers[0]!;
  let x = r * total;
  for (const p of providers) {
    x -= Math.max(0, p.weight);
    if (x < 0) return p;
  }
  return providers[providers.length - 1]!;
}

function withEdgeHeaders(res: Response, provider: string, retried: boolean, ms: number): Response {
  const out = new Response(res.body, res); // copy so headers can be changed
  if (!out.headers.has('x-served-by')) out.headers.set('x-served-by', provider);
  out.headers.set('x-edge-retried', retried ? '1' : '0');
  out.headers.set('x-edge-upstream-ms', String(Math.round(ms)));
  return out;
}

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
