import { useEffect, useState } from 'react';
import { fetchEdgeStatus, type EdgeStatus } from '../api';
import { ErrorState, Skeleton, timeAgo } from '../components/common';
import { Legend, LatencyTimeline, PROVIDER_LABEL, providerVar, RequestsTimeline, TimelineTable, TrafficShareBar } from '../components/DashboardCharts';
import { usePolling } from '../usePolling';

const WINDOW_BUCKETS = 30; // last 5 minutes at 10 s per bucket

/** CloudDuel dashboard: provider availability, who is serving, traffic and response times. */
export function DashboardPage() {
  const live = usePolling(fetchEdgeStatus, 2000, 'edge-status');
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const status = live.data;
  if (!status) return live.error ? <ErrorState error={live.error} onRetry={live.refresh} /> : <DashboardSkeleton />;

  const buckets = status.timeline.slice(-WINDOW_BUCKETS);
  const names = status.providers.map((p) => p.name);
  const errorRate = status.totals.requests ? (status.totals.errors / status.totals.requests) * 100 : 0;
  const serving = status.lastServed && status.now - status.lastServed.at < 15_000 ? status.lastServed.provider : null;

  return (
    <div className="stack dashboard">
      <div className="dash-head">
        <div>
          <p className="eyebrow">Edge router · live</p>
          <h1>Multi-cloud dashboard</h1>
          <p className="muted">
            {status.environment === 'local-simulation' ? 'Local simulation (both "clouds" run in Docker)' : status.environment} ·{' '}
            {status.mode === 'split'
              ? `Traffic split ${names.map((n) => `${PROVIDER_LABEL[n] ?? n} ${status.weights[n]}`).join(' / ')}`
              : `Failover mode, primary ${PROVIDER_LABEL[names[0]!] ?? names[0]}`}{' '}
            · updated {timeAgo(live.updatedAt)}
          </p>
        </div>
        {live.error && <span className="stale-note">Connection to edge lost, retrying… showing last numbers</span>}
      </div>

      <div className="provider-cards">
        {status.providers.map((p) => (
          <section key={p.name} className={`card provider-card ${p.healthy ? '' : 'down'}`} style={{ borderTopColor: providerVar(p.name) }}>
            <div className="provider-title">
              <h2>{PROVIDER_LABEL[p.name] ?? p.name}</h2>
              <span className={`health ${p.healthy ? 'health-up' : 'health-down'}`}>
                <span aria-hidden="true">{p.healthy ? '✓' : '✕'}</span> {p.healthy ? 'Healthy' : 'Down'}
              </span>
            </div>
            {serving === p.name && <p className="serving">▶ Served the latest request</p>}
            <dl className="kv">
              <dt>Requests</dt>
              <dd>{p.requests}</dd>
              <dt>Errors</dt>
              <dd>{p.errors}</dd>
              <dt>Median response</dt>
              <dd>{p.p50Ms != null ? `${p.p50Ms} ms` : '–'}</dd>
              <dt>95th percentile</dt>
              <dd>{p.p95Ms != null ? `${p.p95Ms} ms` : '–'}</dd>
              <dt>Last health check</dt>
              <dd>
                {p.lastCheckAt ? timeAgo(p.lastCheckAt) : '–'}
                {p.lastCheckLatencyMs != null && <span className="muted"> ({p.lastCheckLatencyMs} ms)</span>}
              </dd>
            </dl>
            {p.lastError && <p className="small warn-text">Last error: {p.lastError}</p>}
          </section>
        ))}
      </div>

      <div className="tiles">
        <Tile label="Requests to providers" value={String(status.totals.requests)} />
        <Tile
          label="Provider errors"
          value={String(status.totals.errors)}
          note={`${errorRate.toFixed(errorRate > 0 && errorRate < 1 ? 2 : 1)}% of attempts`}
        />
        <Tile label="Retried on the other cloud" value={String(status.totals.retries)} />
        <Tile label="Failed for users" value={String(status.totals.unrouted)} note="no cloud could answer" />
      </div>

      <section className="card">
        <h2>Traffic distribution</h2>
        <p className="muted small">Share of all requests since the router started</p>
        <TrafficShareBar status={status} />
      </section>

      <section className="card">
        <div className="chart-head">
          <h2>Requests per 10 seconds</h2>
          <Legend names={names} />
        </div>
        <RequestsTimeline status={status} buckets={buckets} />
        <div className="chart-head">
          <h2>Average response time</h2>
          <Legend names={names} />
        </div>
        <LatencyTimeline status={status} buckets={buckets} />
        <p className="muted small">Last 5 minutes. Response time is measured at the edge router, including network time to each cloud.</p>
        <TimelineTable status={status} buckets={buckets} />
      </section>

      <section className="card">
        <h2>Availability events</h2>
        {status.events.length === 0 ? (
          <p className="muted">No outages detected since the router started.</p>
        ) : (
          <ul className="events">
            {status.events.map((e) => (
              <li key={`${e.at}-${e.provider}-${e.change}`}>
                <span className="muted">{new Date(e.at).toLocaleTimeString()}</span>{' '}
                <strong>{PROVIDER_LABEL[e.provider] ?? e.provider}</strong>{' '}
                <span className={`health ${e.change === 'up' ? 'health-up' : 'health-down'}`}>
                  <span aria-hidden="true">{e.change === 'up' ? '✓' : '✕'}</span> {e.change === 'up' ? 'recovered' : 'went down'}
                </span>{' '}
                <span className="muted">({e.reason})</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card tile">
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {note && <div className="tile-label">{note}</div>}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading dashboard">
      <Skeleton width="40%" height="2.2rem" />
      <div className="provider-cards">
        {[0, 1].map((i) => (
          <section key={i} className="card stack">
            <Skeleton width="30%" height="1.5rem" />
            {[0, 1, 2, 3].map((j) => (
              <Skeleton key={j} height="0.9rem" />
            ))}
          </section>
        ))}
      </div>
      <div className="tiles">
        {[0, 1, 2, 3].map((i) => (
          <section key={i} className="card tile">
            <Skeleton width="60%" height="0.8rem" />
            <Skeleton width="40%" height="2rem" style={{ marginTop: '0.5rem' }} />
          </section>
        ))}
      </div>
    </div>
  );
}
