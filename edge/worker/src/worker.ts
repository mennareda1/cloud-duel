/**
 * Cloudflare Worker entry point: the single public address of CloudDuel.
 *
 *   /api/*        -> EdgeRouter: forwarded to AWS or Azure (health, split, retry)
 *   /edge/status  -> shared status from the EdgeState Durable Object (dashboard)
 *   anything else -> the React frontend (Workers static assets)
 *
 * Why a Durable Object: Cloudflare runs many copies of this Worker around the
 * world, each with its own memory. EdgeState is ONE object that holds the
 * shared health status and metrics, and runs the health checks every 15 s.
 * Worker copies report what they observed in small batches (at most one
 * report per copy every 2 s), and adopt the shared health status in return.
 */
import { DurableObject } from 'cloudflare:workers';
import { configFromEnv } from './config.js';
import { EdgeRouter } from './router.js';
import type { EdgeStatus, Observation, ProviderHealth } from './types.js';

export interface Env {
  ASSETS: Fetcher;
  EDGE_STATE: DurableObjectNamespace<EdgeState>;
  AWS_API_URL: string;
  AZURE_API_URL: string;
  EDGE_MODE?: string;
  EDGE_WEIGHTS?: string;
  EDGE_ENVIRONMENT?: string;
  EDGE_REQUEST_TIMEOUT_MS?: string;
}

const HEALTH_INTERVAL_MS = 15_000;
const FLUSH_INTERVAL_MS = 2_000;
const FLUSH_MAX_BATCH = 50;
/** Stop health checks after this long without any traffic (saves free-plan quota). */
const IDLE_STOP_MS = 60 * 60_000;

function edgeConfig(env: Env) {
  return configFromEnv({
    EDGE_PROVIDERS: `aws=${env.AWS_API_URL},azure=${env.AZURE_API_URL}`,
    EDGE_MODE: env.EDGE_MODE,
    EDGE_WEIGHTS: env.EDGE_WEIGHTS,
    EDGE_ENVIRONMENT: env.EDGE_ENVIRONMENT ?? 'production',
    EDGE_REQUEST_TIMEOUT_MS: env.EDGE_REQUEST_TIMEOUT_MS,
  });
}

/** Workers require fetch to be called as a function, not passed as a bare reference. */
const workerFetch: typeof fetch = (input, init) => fetch(input, init);

// ---------- Shared state: one Durable Object for the whole deployment ----------

export class EdgeState extends DurableObject<Env> {
  private readonly router: EdgeRouter;
  private lastActivity = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.router = new EdgeRouter(edgeConfig(env), { fetch: workerFetch, now: Date.now, random: Math.random });
  }

  /** Called by Worker copies with what they observed; returns the shared health. */
  async report(batch: Observation[]): Promise<ProviderHealth[]> {
    for (const o of batch) this.router.ingest(o);
    await this.touch();
    return this.router.health.snapshot().providers;
  }

  async status(): Promise<EdgeStatus> {
    await this.touch();
    return this.router.status();
  }

  async health(): Promise<ProviderHealth[]> {
    await this.touch();
    return this.router.health.snapshot().providers;
  }

  /** Durable Object alarm: periodic health checks while CloudDuel is in use. */
  override async alarm(): Promise<void> {
    await this.router.runHealthChecks();
    if (Date.now() - this.lastActivity < IDLE_STOP_MS) {
      await this.ctx.storage.setAlarm(Date.now() + HEALTH_INTERVAL_MS);
    }
  }

  private async touch(): Promise<void> {
    this.lastActivity = Date.now();
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + 100); // check soon, then every 15 s
    }
  }
}

// ---------- Per-copy state (lives as long as this Worker copy) ----------

let router: EdgeRouter | undefined;
let buffer: Observation[] = [];
let lastFlush = 0;
let flushScheduled = false;
let healthLoaded = false;

function sharedState(env: Env) {
  return env.EDGE_STATE.get(env.EDGE_STATE.idFromName('global'));
}

async function flush(env: Env): Promise<void> {
  const batch = buffer;
  buffer = [];
  lastFlush = Date.now();
  if (batch.length === 0) return;
  try {
    router?.health.adopt(await sharedState(env).report(batch));
  } catch (err) {
    console.error('Could not report to EdgeState', err); // metrics lost, routing unaffected
  }
}

function scheduleFlush(env: Env, ctx: ExecutionContext): void {
  if (buffer.length >= FLUSH_MAX_BATCH || Date.now() - lastFlush >= FLUSH_INTERVAL_MS) {
    ctx.waitUntil(flush(env));
  } else if (!flushScheduled) {
    // Make sure the last few observations are reported even if no more traffic comes.
    flushScheduled = true;
    ctx.waitUntil(
      new Promise<void>((resolve) => setTimeout(resolve, FLUSH_INTERVAL_MS)).then(() => {
        flushScheduled = false;
        return flush(env);
      }),
    );
  }
}

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Encryption in transit: workers.dev has no "Always use HTTPS" setting,
    // so the Worker redirects plain HTTP itself (except local `wrangler dev`).
    // Cloudflare may hand the Worker an https:// URL even for a plain-HTTP
    // visitor; the visitor's real scheme is in X-Forwarded-Proto.
    const visitorScheme = request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
    if (visitorScheme === 'http' && !isLocalHost(url.hostname)) {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }

    if (url.pathname === '/edge/status' && request.method === 'GET') {
      return json(200, await sharedState(env).status());
    }

    // Cloud-to-cloud sync is never routed from the internet (defence in depth:
    // the endpoint also requires an HMAC signature).
    if (url.pathname.toLowerCase().startsWith('/api/internal/')) {
      return json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    }

    if (url.pathname.startsWith('/api/')) {
      router ??= new EdgeRouter(edgeConfig(env), {
        fetch: workerFetch,
        now: Date.now,
        random: Math.random,
        observe: (o) => buffer.push(o),
      });
      if (!healthLoaded) {
        // A new Worker copy: start from the shared health status, not "all healthy".
        healthLoaded = true;
        try {
          router.health.adopt(await sharedState(env).health());
        } catch {
          /* fall back to local detection */
        }
      }
      const response = await router.handle(request);
      scheduleFlush(env, ctx);
      return response;
    }

    return env.ASSETS.fetch(request); // frontend files (index.html for app routes)
  },
} satisfies ExportedHandler<Env>;

function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}
