import { describe, expect, it } from 'vitest';
import { Metrics } from '../src/metrics.js';

describe('Metrics', () => {
  it('excludes failed attempts from response times but counts them as errors', () => {
    const m = new Metrics(() => 50_000);
    m.record('azure', 5000, false); // a timeout
    m.record('azure', 10, true);
    m.record('azure', 20, true);
    expect(m.stats('azure')).toMatchObject({ requests: 3, errors: 1, p95Ms: 20, avgMs: 15 });
    const bucket = m.timeline(['azure']).at(-1)!;
    expect(bucket).toMatchObject({ requests: { azure: 3 }, errors: 1, avgMs: { azure: 15 } });
  });

  it('keeps a fixed-length timeline with empty buckets filled in', () => {
    let now = 0;
    const m = new Metrics(() => now, 10_000, 6);
    m.record('aws', 5, true);
    now = 30_000;
    m.record('aws', 7, true);
    const t = m.timeline(['aws']);
    expect(t).toHaveLength(6);
    expect(t.map((b) => b.requests.aws)).toEqual([0, 0, 1, 0, 0, 1]);
    expect(t[3]!.avgMs.aws).toBeNull();
  });
});
