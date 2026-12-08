/**
 * Dashboard charts (SVG). Rules applied (see the dataviz guidelines):
 * - color follows the provider, never its rank: aws = coral clay, azure = fig purple
 * - a legend for 2+ series; text uses text colors, never the series color
 * - thin marks, 2px gaps between touching segments, 4px rounded data ends
 * - every mark has a hover tooltip; a table view carries the exact numbers
 */
import type { EdgeStatus } from '../api';

export const PROVIDER_LABEL: Record<string, string> = { aws: 'AWS', azure: 'Azure' };
export const providerVar = (name: string) => `var(--${name === 'aws' || name === 'azure' ? name : 'other'})`;
const label = (name: string) => PROVIDER_LABEL[name] ?? name;
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function Legend({ names }: { names: string[] }) {
  return (
    <ul className="legend">
      {names.map((n) => (
        <li key={n}>
          <span className="swatch" style={{ background: providerVar(n) }} aria-hidden="true" />
          {label(n)}
        </li>
      ))}
    </ul>
  );
}

/** 100% bar: share of all requests per provider, labelled with the percentage. */
export function TrafficShareBar({ status }: { status: EdgeStatus }) {
  const total = status.providers.reduce((s, p) => s + p.requests, 0);
  if (total === 0) return <p className="muted">No requests yet. Use the app or run scripts\traffic.ps1.</p>;
  const parts = status.providers.filter((p) => p.requests > 0);
  return (
    <div>
      <div className="share-bar" role="img" aria-label={parts.map((p) => `${label(p.name)} ${Math.round((p.requests / total) * 100)}%`).join(', ')}>
        {parts.map((p) => {
          const pct = (p.requests / total) * 100;
          return (
            <div
              key={p.name}
              className="share-seg"
              style={{ flexGrow: p.requests, background: providerVar(p.name) }}
              title={`${label(p.name)}: ${p.requests} requests (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>
      <ul className="share-labels">
        {status.providers.map((p) => (
          <li key={p.name}>
            <span className="swatch" style={{ background: providerVar(p.name) }} aria-hidden="true" />
            {label(p.name)} <strong>{total ? Math.round((p.requests / total) * 100) : 0}%</strong>
            <span className="muted"> ({p.requests})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const W = 640;
const H = 190;
const M = { top: 10, right: 8, bottom: 22, left: 40 };
const plotW = W - M.left - M.right;
const plotH = H - M.top - M.bottom;

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

function Axes({ max, unit, buckets }: { max: number; unit: string; buckets: EdgeStatus['timeline'] }) {
  const ticks = [0, max / 2, max];
  const labelIdx = [0, Math.floor((buckets.length - 1) / 2), buckets.length - 1];
  const band = plotW / buckets.length;
  return (
    <g className="axes">
      {ticks.map((t) => {
        const y = M.top + plotH - (t / max) * plotH;
        return (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={y} y2={y} className="grid" />
            <text x={M.left - 6} y={y + 4} textAnchor="end">
              {Math.round(t)}
              {t === max ? unit : ''}
            </text>
          </g>
        );
      })}
      {labelIdx.map((i) => (
        <text key={i} x={M.left + band * i + band / 2} y={H - 6} textAnchor={i === 0 ? 'start' : i === buckets.length - 1 ? 'end' : 'middle'}>
          {clock(buckets[i]!.t)}
        </text>
      ))}
    </g>
  );
}

/** Stacked columns: requests per 10-second bucket, split by provider. */
export function RequestsTimeline({ status, buckets }: { status: EdgeStatus; buckets: EdgeStatus['timeline'] }) {
  const names = status.providers.map((p) => p.name);
  const totals = buckets.map((b) => names.reduce((s, n) => s + (b.requests[n] ?? 0), 0));
  const max = niceMax(Math.max(...totals));
  const band = plotW / buckets.length;
  const colW = Math.min(16, band * 0.7);
  const GAP = 2;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Requests per 10 seconds by provider">
      <Axes max={max} unit="" buckets={buckets} />
      {buckets.map((b, i) => {
        const x = M.left + band * i + (band - colW) / 2;
        let y = M.top + plotH;
        const segs = names.filter((n) => (b.requests[n] ?? 0) > 0);
        const tip = `${clock(b.t)}: ${names.map((n) => `${label(n)} ${b.requests[n] ?? 0}`).join(', ')}${b.errors ? `, errors ${b.errors}` : ''}`;
        return (
          <g key={b.t} className="col">
            {segs.map((n, si) => {
              const h = ((b.requests[n] ?? 0) / max) * plotH;
              const isTop = si === segs.length - 1;
              const segH = Math.max(1, h - (isTop ? 0 : GAP));
              y -= h;
              const top = y + (isTop ? 0 : GAP);
              return isTop ? (
                <path key={n} d={roundedTop(x, top, colW, segH, 4)} fill={providerVar(n)} />
              ) : (
                <rect key={n} x={x} y={top} width={colW} height={segH} fill={providerVar(n)} />
              );
            })}
            <rect className="hit" x={M.left + band * i} y={M.top} width={band} height={plotH}>
              <title>{tip}</title>
            </rect>
          </g>
        );
      })}
    </svg>
  );
}

/** Lines: average response time per bucket per provider (gaps where no traffic). */
export function LatencyTimeline({ status, buckets }: { status: EdgeStatus; buckets: EdgeStatus['timeline'] }) {
  const names = status.providers.map((p) => p.name);
  const values = buckets.flatMap((b) => names.map((n) => b.avgMs[n] ?? 0));
  const max = niceMax(Math.max(...values));
  const band = plotW / buckets.length;
  const xAt = (i: number) => M.left + band * i + band / 2;
  const yAt = (v: number) => M.top + plotH - (v / max) * plotH;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Average response time by provider">
      <Axes max={max} unit=" ms" buckets={buckets} />
      {names.map((n) => (
        <g key={n}>
          <path d={linePath(buckets.map((b) => b.avgMs[n] ?? null), xAt, yAt)} fill="none" stroke={providerVar(n)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {/* single isolated points would be invisible as a line: draw a dot */}
          {buckets.map((b, i) => {
            const v = b.avgMs[n];
            const prev = buckets[i - 1]?.avgMs[n];
            const next = buckets[i + 1]?.avgMs[n];
            return v != null && prev == null && next == null ? <circle key={i} cx={xAt(i)} cy={yAt(v)} r={4} fill={providerVar(n)} /> : null;
          })}
        </g>
      ))}
      {buckets.map((b, i) => (
        <rect key={b.t} className="hit" x={M.left + band * i} y={M.top} width={band} height={plotH}>
          <title>{`${clock(b.t)}: ${names.map((n) => `${label(n)} ${b.avgMs[n] != null ? `${b.avgMs[n]} ms` : '–'}`).join(', ')}`}</title>
        </rect>
      ))}
    </svg>
  );
}

export function TimelineTable({ status, buckets }: { status: EdgeStatus; buckets: EdgeStatus['timeline'] }) {
  const names = status.providers.map((p) => p.name);
  const rows = buckets.filter((b) => names.some((n) => (b.requests[n] ?? 0) > 0) || b.errors > 0).reverse();
  return (
    <details className="table-view">
      <summary>Show as table</summary>
      {rows.length === 0 ? (
        <p className="muted">No traffic in this period.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Time</th>
              {names.map((n) => (
                <th key={n} scope="col" className="num">
                  {label(n)} req
                </th>
              ))}
              {names.map((n) => (
                <th key={n} scope="col" className="num">
                  {label(n)} avg ms
                </th>
              ))}
              <th scope="col" className="num">
                Errors
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.t}>
                <td>{clock(b.t)}</td>
                {names.map((n) => (
                  <td key={n} className="num">
                    {b.requests[n] ?? 0}
                  </td>
                ))}
                {names.map((n) => (
                  <td key={n} className="num">
                    {b.avgMs[n] ?? '–'}
                  </td>
                ))}
                <td className="num">{b.errors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

function linePath(values: Array<number | null>, xAt: (i: number) => number, yAt: (v: number) => number): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v == null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)} `;
    pen = true;
  });
  return d.trim();
}
