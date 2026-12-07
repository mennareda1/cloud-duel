/**
 * On Cloudflare, each Worker copy reports what it saw (observations) to one
 * shared Durable Object. These tests check that replaying the observations
 * on a second router reproduces the same health and metrics.
 */
import { describe, expect, it } from 'vitest';
import { HealthTracker } from '../src/health.js';
import { Metrics } from '../src/metrics.js';
import { EdgeRouter } from '../src/router.js';
import type { EdgeConfig, Observation } from '../src/types.js';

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
};

/** AWS refuses connections; Azure answers. */
const fetchFn = (async (input: string | URL | Request) => {
  const url = new URL(String(input));
  if (url.hostname === 'aws') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  return new Response('{"status":"ok"}', { status: 200, headers: { 'x-served-by': 'azure' } });
}) as typeof fetch;

describe('observations', () => {
  it('are reported for every attempt, retry and failure', async () => {
    const seen: Observation[] = [];
    let now = 1_000_000;
    const worker = new EdgeRouter(config, { fetch: fetchFn, now: () => (now += 5), random: () => 0, observe: (o) => seen.push(o) });
    await worker.handle(new Request('http://edge/api/health'));
    expect(seen.map((o) => o.type)).toEqual(['attempt', 'retry', 'attempt']);
    expect(seen[0]).toMatchObject({ provider: 'aws', ok: false, healthy: false });
    expect(seen[2]).toMatchObject({ provider: 'azure', ok: true, healthy: true });
  });

  it('replayed on another router reproduce the same totals and health', async () => {
    const seen: Observation[] = [];
    let now = 1_000_000;
    const clock = () => (now += 5);
    const worker = new EdgeRouter(config, { fetch: fetchFn, now: clock, random: () => 0, observe: (o) => seen.push(o) });
    const shared = new EdgeRouter(config, { fetch: fetchFn, now: clock, random: () => 0 });
    for (let i = 0; i < 3; i++) await worker.handle(new Request('http://edge/api/health'));
    for (const o of seen) shared.ingest(o);

    const a = worker.status();
    const b = shared.status();
    expect(b.totals).toEqual(a.totals);
    expect(b.providers.map((p) => [p.name, p.healthy, p.requests])).toEqual(
      a.providers.map((p) => [p.name, p.healthy, p.requests]),
    );
    expect(b.providers.find((p) => p.name === 'aws')!.healthy).toBe(false);
  });
});

describe('Metrics with late observations', () => {
  it('puts a late observation into the bucket of its own time', () => {
    let now = 100_000;
    const m = new Metrics(() => now, 10_000, 6);
    m.record('aws', 5, true, 95_000); // happened in the previous bucket, arrived late
    m.record('aws', 7, true, 100_000);
    now = 105_000;
    const t = m.timeline(['aws']);
    expect(t.at(-1)).toMatchObject({ t: 100_000, requests: { aws: 1 } });
    expect(t.at(-2)).toMatchObject({ t: 90_000, requests: { aws: 1 } });
  });
});

describe('HealthTracker.adopt', () => {
  it('takes over shared state without adding events', () => {
    const h = new HealthTracker(['aws', 'azure'], 2, () => 1);
    const shared = new HealthTracker(['aws', 'azure'], 2, () => 1);
    shared.recordFailure('aws', 'down', true);
    shared.recordFailure('aws', 'down', true);
    h.adopt(shared.snapshot().providers);
    expect(h.isHealthy('aws')).toBe(false);
    expect(h.snapshot().events).toHaveLength(0);
  });
});
