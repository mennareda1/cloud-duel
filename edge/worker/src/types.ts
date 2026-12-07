/** Shared types for the edge router and the dashboard that displays its status. */

export type RoutingMode = 'failover' | 'split';

export interface ProviderConfig {
  name: string; // "aws" | "azure"
  baseUrl: string; // e.g. https://abc.execute-api.us-east-1.amazonaws.com
  weight: number; // share of traffic in split mode
}

export interface EdgeConfig {
  providers: ProviderConfig[]; // in priority order (first = primary in failover mode)
  mode: RoutingMode;
  requestTimeoutMs: number; // per attempt
  healthTimeoutMs: number;
  /** Consecutive failures before a provider is marked down. */
  unhealthyAfter: number;
  /** Shown on the dashboard, e.g. "local-simulation" or "production". */
  environment: string;
}

export interface ProviderHealth {
  name: string;
  healthy: boolean;
  consecutiveFailures: number;
  lastCheckAt: number | null;
  lastCheckLatencyMs: number | null;
  lastError: string | null;
  lastChangeAt: number | null;
}

export interface HealthEvent {
  at: number;
  provider: string;
  change: 'down' | 'up';
  reason: string;
}

export interface ProviderStats {
  requests: number;
  errors: number;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
}

export interface TimelineBucket {
  t: number; // bucket start (ms since epoch)
  requests: Record<string, number>;
  errors: number;
  avgMs: Record<string, number | null>;
}

export interface EdgeStatus {
  environment: string;
  mode: RoutingMode;
  weights: Record<string, number>;
  startedAt: number;
  now: number;
  bucketMs: number;
  providers: Array<ProviderHealth & ProviderStats>;
  totals: { requests: number; errors: number; retries: number; unrouted: number };
  lastServed: { provider: string; at: number } | null;
  timeline: TimelineBucket[];
  events: HealthEvent[];
}
