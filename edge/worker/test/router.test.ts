import { describe, expect, it } from 'vitest';
import { configFromEnv } from '../src/config.js';
import { EdgeRouter } from '../src/router.js';
import type { EdgeConfig } from '../src/types.js';

type Behavior = 'ok' | 'refused' | 503 | 'timeout' | 500;

/** A fake network: each provider behaves as configured and records calls. */
function fakeNetwork(initial: Record<string, Behavior>) {
  const behavior = { ...initial };
  const calls: Array<{ provider: string; method: string; path: string; body: string | null }> = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const provider = url.hostname; // "aws" or "azure"
    const b = behavior[provider];
    const body = init?.body ? new TextDecoder().decode(init.body as ArrayBuffer) : null;
    calls.push({ provider, method: init?.method ?? 'GET', path: url.pathname, body });
    if (b === 'refused') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    if (b === 'timeout') throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
    if (typeof b === 'number') return new Response(JSON.stringify({ status: 'unhealthy' }), { status: b });
    return new Response(JSON.stringify({ status: 'ok', path: url.pathname }), {
      status: 200,
      headers: { 'x-served-by': provider, 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchFn, behavior, calls };
}

function makeRouter(overrides: Partial<EdgeConfig> = {}, net = fakeNetwork({ aws: 'ok', azure: 'ok' }), random = 0.1) {
  let now = 1_000_000;
  const config: EdgeConfig = {
    providers: [
      { name: 'aws', baseUrl: 'http://aws', weight: 1 },
      { name: 'azure', baseUrl: 'http://azure', weight: 1 },
    ],
    mode: 'failover',
    requestTimeoutMs: 1000,
    healthTimeoutMs: 1000,
    unhealthyAfter: 2,
    environment: 'test',
    ...overrides,
  };
  const router = new EdgeRouter(config, { fetch: net.fetchFn, now: () => (now += 5), random: () => random });
  return { router, net };
}

const get = (path: string) => new Request(`http://edge${path}`);
const post = (path: string, body: unknown) =>
  new Request(`http://edge${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

describe('EdgeRouter routing', () => {
  it('sends traffic to the primary provider in failover mode', async () => {
    const { router } = makeRouter();
    const res = await router.handle(get('/api/health'));
    expect(res.headers.get('x-served-by')).toBe('aws');
    expect(res.headers.get('x-edge-retried')).toBe('0');
  });

  it('splits traffic by weight in split mode', async () => {
    const low = makeRouter({ mode: 'split' }, undefined, 0.1);
    const high = makeRouter({ mode: 'split' }, undefined, 0.9);
    expect((await low.router.handle(get('/api/health'))).headers.get('x-served-by')).toBe('aws');
    expect((await high.router.handle(get('/api/health'))).headers.get('x-served-by')).toBe('azure');
  });

  it('forwards method, path, query and body unchanged', async () => {
    const { router, net } = makeRouter();
    await router.handle(post('/api/polls/p1/votes?x=1', { optionId: 'o2' }));
    expect(net.calls[0]).toMatchObject({ provider: 'aws', method: 'POST', path: '/api/polls/p1/votes', body: '{"optionId":"o2"}' });
  });

  it('serves its status at /edge/status and rejects other paths', async () => {
    const { router } = makeRouter();
    const status = await router.handle(get('/edge/status'));
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ mode: 'failover', environment: 'test' });
    expect((await router.handle(get('/elsewhere'))).status).toBe(404);
  });
});

describe('EdgeRouter session affinity (split mode)', () => {
  const withCookie = (path: string, cookie: string) => new Request(`http://edge${path}`, { headers: { cookie } });

  it('pins a new client to the provider that served it', async () => {
    const { router } = makeRouter({ mode: 'split' }, undefined, 0.9);
    const res = await router.handle(get('/api/health'));
    expect(res.headers.get('x-served-by')).toBe('azure');
    expect(res.headers.get('set-cookie')).toMatch(/^cd_route=azure; Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/);
  });

  it('keeps a pinned client on its provider regardless of the random split', async () => {
    const { router, net } = makeRouter({ mode: 'split' }, undefined, 0.1); // the split alone would pick aws
    const res = await router.handle(withCookie('/api/health', 'theme=dark; cd_route=azure'));
    expect(res.headers.get('x-served-by')).toBe('azure');
    expect(res.headers.get('set-cookie')).toBeNull(); // already pinned correctly
    expect(net.calls).toHaveLength(1);
  });

  it('moves a pinned client when its provider fails, and re-pins it', async () => {
    const net = fakeNetwork({ aws: 'ok', azure: 'refused' });
    const { router } = makeRouter({ mode: 'split' }, net, 0.1);
    const res = await router.handle(withCookie('/api/health', 'cd_route=azure'));
    expect(res.headers.get('x-served-by')).toBe('aws');
    expect(res.headers.get('set-cookie')).toMatch(/^cd_route=aws;/);
  });

  it('does not forward browser cookies to the providers', async () => {
    let forwarded: string | null = 'not called';
    const fetchFn = (async (_input: string, init?: RequestInit) => {
      forwarded = new Headers(init?.headers).get('cookie');
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const router = new EdgeRouter(
      { providers: [{ name: 'aws', baseUrl: 'http://aws', weight: 1 }], mode: 'split', requestTimeoutMs: 1000, healthTimeoutMs: 1000, unhealthyAfter: 2, environment: 'test' },
      { fetch: fetchFn, now: () => 0, random: () => 0 },
    );
    await router.handle(withCookie('/api/health', 'cd_route=aws'));
    expect(forwarded).toBeNull();
  });

  it('ignores the cookie in failover mode', async () => {
    const { router } = makeRouter({ mode: 'failover' });
    const res = await router.handle(withCookie('/api/health', 'cd_route=azure'));
    expect(res.headers.get('x-served-by')).toBe('aws');
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('EdgeRouter failover', () => {
  it('retries a GET on the other provider when the first is unreachable', async () => {
    const { router } = makeRouter({}, fakeNetwork({ aws: 'refused', azure: 'ok' }));
    const res = await router.handle(get('/api/polls/p1/results'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-served-by')).toBe('azure');
    expect(res.headers.get('x-edge-retried')).toBe('1');
    expect(router.status().totals.retries).toBe(1);
  });

  it('retries a vote after a 503, because voting twice stores one vote', async () => {
    const { router } = makeRouter({}, fakeNetwork({ aws: 503, azure: 'ok' }));
    const res = await router.handle(post('/api/polls/p1/votes', { optionId: 'o1' }));
    expect(res.headers.get('x-served-by')).toBe('azure');
  });

  it('does NOT retry a timed-out poll creation (it may have succeeded)', async () => {
    const { router, net } = makeRouter({}, fakeNetwork({ aws: 'timeout', azure: 'ok' }));
    const res = await router.handle(post('/api/polls', { question: 'Q', options: ['A', 'B'] }));
    expect(res.status).toBe(502);
    expect(net.calls.filter((c) => c.provider === 'azure')).toHaveLength(0);
  });

  it('does retry a poll creation whose connection was refused (it never arrived)', async () => {
    const { router } = makeRouter({}, fakeNetwork({ aws: 'refused', azure: 'ok' }));
    const res = await router.handle(post('/api/polls', { question: 'Q', options: ['A', 'B'] }));
    expect(res.headers.get('x-served-by')).toBe('azure');
  });

  it('does not treat an application 500 as an outage', async () => {
    const { router, net } = makeRouter({}, fakeNetwork({ aws: 500, azure: 'ok' }));
    const res = await router.handle(get('/api/polls'));
    expect(res.status).toBe(500);
    expect(net.calls).toHaveLength(1);
    expect(router.health.isHealthy('aws')).toBe(true);
  });

  it('returns 502 when every provider is down', async () => {
    const { router } = makeRouter({}, fakeNetwork({ aws: 'refused', azure: 'refused' }));
    const res = await router.handle(get('/api/health'));
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NO_PROVIDER_AVAILABLE');
    expect(router.status().totals.unrouted).toBe(1);
  });
});

describe('EdgeRouter retry of logins', () => {
  it('retries a login on the other provider when the first answers 503 (login changes nothing)', async () => {
    const net = fakeNetwork({ aws: 503, azure: 'ok' });
    const { router } = makeRouter({ mode: 'failover' }, net);
    const res = await router.handle(post('/api/auth/login', { email: 'a@b.c', password: 'x' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-served-by')).toBe('azure');
    expect(res.headers.get('x-edge-retried')).toBe('1');
  });

  it('does not retry a registration after a 503 (it might have been stored)', async () => {
    const net = fakeNetwork({ aws: 503, azure: 'ok' });
    const { router } = makeRouter({ mode: 'failover' }, net);
    const res = await router.handle(post('/api/auth/register', { email: 'a@b.c' }));
    expect(res.status).toBe(503);
    expect(net.calls).toHaveLength(1);
  });
});

describe('EdgeRouter health checks', () => {
  it('marks a provider down after 2 failed checks and moves all traffic away', async () => {
    const net = fakeNetwork({ aws: 'refused', azure: 'ok' });
    const { router } = makeRouter({}, net);
    await router.runHealthChecks();
    expect(router.health.isHealthy('aws')).toBe(true); // one failure is not enough
    await router.runHealthChecks();
    expect(router.health.isHealthy('aws')).toBe(false);

    net.calls.length = 0;
    const res = await router.handle(get('/api/health'));
    expect(res.headers.get('x-served-by')).toBe('azure');
    expect(net.calls.map((c) => c.provider)).toEqual(['azure']); // no wasted attempt on aws
    expect(router.status().events[0]).toMatchObject({ provider: 'aws', change: 'down' });
  });

  it('brings a provider back after one successful check', async () => {
    const net = fakeNetwork({ aws: 503, azure: 'ok' });
    const { router } = makeRouter({}, net);
    await router.runHealthChecks();
    await router.runHealthChecks();
    expect(router.health.isHealthy('aws')).toBe(false);
    net.behavior.aws = 'ok';
    await router.runHealthChecks();
    expect(router.health.isHealthy('aws')).toBe(true);
    expect(router.status().events.map((e) => e.change)).toEqual(['up', 'down']);
  });

  it('records request counts, latency and a timeline per provider', async () => {
    const { router } = makeRouter({ mode: 'split' }, undefined, 0.1);
    for (let i = 0; i < 3; i++) await router.handle(get('/api/health'));
    const status = router.status();
    const aws = status.providers.find((p) => p.name === 'aws')!;
    expect(aws).toMatchObject({ requests: 3, errors: 0 });
    expect(aws.p50Ms).toBeGreaterThan(0);
    expect(status.lastServed?.provider).toBe('aws');
    expect(status.timeline.at(-1)?.requests.aws).toBe(3);
  });
});

describe('configFromEnv', () => {
  it('parses providers, weights and mode', () => {
    const config = configFromEnv({
      EDGE_PROVIDERS: 'aws=http://api-aws:3000/, azure=http://api-azure:3000',
      EDGE_WEIGHTS: 'aws=70,azure=30',
      EDGE_MODE: 'failover',
    });
    expect(config.providers).toEqual([
      { name: 'aws', baseUrl: 'http://api-aws:3000', weight: 70 },
      { name: 'azure', baseUrl: 'http://api-azure:3000', weight: 30 },
    ]);
    expect(config.mode).toBe('failover');
  });

  it('rejects missing providers and unknown modes', () => {
    expect(() => configFromEnv({})).toThrow(/EDGE_PROVIDERS/);
    expect(() => configFromEnv({ EDGE_PROVIDERS: 'aws=http://x', EDGE_MODE: 'random' })).toThrow(/EDGE_MODE/);
  });
});
