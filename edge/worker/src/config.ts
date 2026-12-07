import type { EdgeConfig, ProviderConfig, RoutingMode } from './types.js';

/**
 * Read router settings from environment variables:
 *   EDGE_PROVIDERS  "aws=http://api-aws:3000,azure=http://api-azure:3000"  (priority order)
 *   EDGE_WEIGHTS    "aws=50,azure=50"   (split mode; default equal)
 *   EDGE_MODE       "split" | "failover"   (default split)
 *   EDGE_ENVIRONMENT  label shown on the dashboard
 */
export function configFromEnv(env: Record<string, string | undefined>): EdgeConfig {
  const pairs = parsePairs(env.EDGE_PROVIDERS ?? '', 'EDGE_PROVIDERS');
  if (pairs.length === 0) throw new Error('EDGE_PROVIDERS must list at least one provider, e.g. aws=http://localhost:3001');
  const weights = new Map(parsePairs(env.EDGE_WEIGHTS ?? '', 'EDGE_WEIGHTS').map(([k, v]) => [k, Number(v)]));

  const providers: ProviderConfig[] = pairs.map(([name, baseUrl]) => {
    const parsed = new URL(baseUrl); // throws on an invalid URL
    const weight = weights.get(name) ?? 1;
    if (!Number.isFinite(weight) || weight < 0) throw new Error(`EDGE_WEIGHTS: invalid weight for ${name}`);
    return { name, baseUrl: parsed.origin + parsed.pathname.replace(/\/$/, ''), weight };
  });

  const mode = (env.EDGE_MODE ?? 'split') as RoutingMode;
  if (mode !== 'split' && mode !== 'failover') throw new Error('EDGE_MODE must be "split" or "failover"');

  return {
    providers,
    mode,
    requestTimeoutMs: Number(env.EDGE_REQUEST_TIMEOUT_MS ?? 5000),
    healthTimeoutMs: Number(env.EDGE_HEALTH_TIMEOUT_MS ?? 3000),
    unhealthyAfter: Number(env.EDGE_UNHEALTHY_AFTER ?? 2),
    environment: env.EDGE_ENVIRONMENT ?? 'local-simulation',
  };
}

function parsePairs(value: string, name: string): Array<[string, string]> {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf('=');
      if (i <= 0) throw new Error(`${name}: expected name=value, got "${pair}"`);
      return [pair.slice(0, i).trim(), pair.slice(i + 1).trim()];
    });
}
