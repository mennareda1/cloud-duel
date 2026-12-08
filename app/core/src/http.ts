/**
 * Framework-neutral HTTP layer. Every cloud adapter (Express, AWS Lambda,
 * Azure Functions) converts its own request format into HttpRequest, calls
 * handleHttp, and sends back the HttpResponse. Routes, status codes and
 * error handling are therefore identical on every cloud.
 *
 * The API is documented in docs/api.md.
 */
import { AuthService, toPublicUser } from './auth.js';
import { createContext, type ServiceContext } from './context.js';
import { AppError, parse as parseSchema } from './errors.js';
import { PollService } from './polls.js';
import type { Repository } from './repository.js';
import {
  SYNC_PATH,
  SYNC_SIGNATURE_HEADER,
  SYNC_TIMESTAMP_HEADER,
  syncBatchSchema,
  verifySyncSignature,
  type SyncResponse,
} from './sync.js';
import type { Principal, Provider } from './types.js';

export interface AppConfig {
  repo: Repository;
  provider: Provider;
  jwtSecret: string;
  tokenTtlSeconds?: number;
  bcryptRounds?: number;
  now?: () => Date;
  /**
   * Shared secret for POST /api/internal/sync (cross-cloud replication).
   * If not set, the sync endpoint answers 404 (e.g. local development).
   */
  syncSecret?: string;
  /** Where unexpected errors are reported (CloudWatch / App Insights pick up console output). */
  logError?: (message: string, err: unknown) => void;
}

export interface App {
  ctx: ServiceContext;
  auth: AuthService;
  polls: PollService;
  logError: (message: string, err: unknown) => void;
  syncSecret?: string;
}

export function createApp(config: AppConfig): App {
  const ctx = createContext(config.repo, config.provider, config.now);
  const authOptions = {
    jwtSecret: config.jwtSecret,
    ...(config.tokenTtlSeconds !== undefined && { tokenTtlSeconds: config.tokenTtlSeconds }),
    ...(config.bcryptRounds !== undefined && { bcryptRounds: config.bcryptRounds }),
  };
  return {
    ctx,
    auth: new AuthService(ctx, authOptions),
    polls: new PollService(ctx),
    logError: config.logError ?? ((message, err) => console.error(message, err)),
    ...(config.syncSecret && { syncSecret: config.syncSecret }),
  };
}

export interface HttpRequest {
  method: string;
  /** Path without query string, e.g. "/api/polls/123". */
  path: string;
  /** Header names in any letter case. */
  headers: Record<string, string | string[] | undefined>;
  /** Raw request body text (JSON expected), or null/undefined if none. */
  body?: string | null;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  /** JSON text, ready to send. */
  body: string;
}

interface RouteArgs {
  app: App;
  params: Record<string, string>;
  /** Parsed JSON body ({} if empty). */
  json: () => unknown;
  /** The logged-in user; throws 401 if the token is missing or invalid. */
  principal: () => Promise<Principal>;
  /** Raw body text (needed to check a signature) and a header lookup. */
  rawBody: string;
  header: (name: string) => string | undefined;
}

interface RouteResult {
  status?: number;
  data: unknown;
}

interface Route {
  method: string;
  segments: string[];
  handler: (args: RouteArgs) => Promise<RouteResult>;
}

const routes: Route[] = [];
function route(method: string, pattern: string, handler: Route['handler']): void {
  routes.push({ method, segments: splitPath(pattern), handler });
}

// ---------- routes ----------

route('GET', '/api/health', async ({ app }) => {
  const started = Date.now();
  const base = { provider: app.ctx.provider, time: app.ctx.now().toISOString() };
  try {
    await app.ctx.repo.ping();
    return { data: { status: 'ok', database: 'ok', databaseLatencyMs: Date.now() - started, ...base } };
  } catch (err) {
    app.logError('Health check: database unreachable', err);
    return { status: 503, data: { status: 'unhealthy', database: 'unreachable', ...base } };
  }
});

route('POST', '/api/auth/register', async ({ app, json }) => ({ status: 201, data: await app.auth.register(json()) }));
route('POST', '/api/auth/login', async ({ app, json }) => ({ data: await app.auth.login(json()) }));
route('GET', '/api/auth/me', async ({ app, principal }) => {
  const p = await principal();
  const user = await app.ctx.repo.getUserById(p.userId);
  if (!user) throw new AppError('UNAUTHORIZED', 'User no longer exists');
  return { data: toPublicUser(user) };
});

route('GET', '/api/polls', async ({ app, principal }) => ({ data: await app.polls.listMyPolls(await principal()) }));
route('POST', '/api/polls', async ({ app, principal, json }) => ({
  status: 201,
  data: await app.polls.createPoll(await principal(), json()),
}));
route('GET', '/api/polls/:id', async ({ app, principal, params }) => ({
  data: await app.polls.getPoll(await principal(), params.id!),
}));
route('POST', '/api/polls/:id/status', async ({ app, principal, params, json }) => ({
  data: await app.polls.setStatus(await principal(), params.id!, json()),
}));
route('POST', '/api/polls/:id/votes', async ({ app, principal, params, json }) => ({
  data: await app.polls.vote(await principal(), params.id!, json()),
}));
route('GET', '/api/polls/:id/results', async ({ app, principal, params }) => ({
  data: await app.polls.getResults(await principal(), params.id!),
}));
route('GET', '/api/join/:code', async ({ app, principal, params }) => ({
  data: await app.polls.joinByCode(await principal(), params.code),
}));

// Internal: changes replicated from the other cloud. Not for browsers; the
// edge Worker also refuses to forward /api/internal/* from the internet.
route('POST', SYNC_PATH, async ({ app, rawBody, header }) => {
  const secret = app.syncSecret;
  if (!secret) throw new AppError('NOT_FOUND', `No route for POST ${SYNC_PATH}`);
  if (!verifySyncSignature(secret, header(SYNC_TIMESTAMP_HEADER), header(SYNC_SIGNATURE_HEADER), rawBody, app.ctx.now())) {
    throw new AppError('UNAUTHORIZED', 'Invalid or expired sync signature');
  }
  const { changes } = parseSchema(syncBatchSchema, parseJsonBody(rawBody));
  const result: SyncResponse = { applied: 0, stale: 0, conflict: 0 };
  for (const change of changes) {
    const outcome = await app.ctx.repo.applySync(change);
    result[outcome] += 1;
    if (outcome === 'conflict') {
      app.logError('Sync conflict (unique email/code owned by another record)', { type: change.type, origin: change.record.originProvider });
    }
  }
  return { data: result };
});

// ---------- dispatcher ----------

export async function handleHttp(app: App, req: HttpRequest): Promise<HttpResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-served-by': app.ctx.provider, // shows which cloud answered
  };
  const respond = (status: number, data: unknown, extra: Record<string, string> = {}): HttpResponse => ({
    status,
    headers: { ...headers, ...extra },
    body: JSON.stringify(data),
  });

  try {
    const method = req.method.toUpperCase();
    const pathSegments = splitPath(req.path);
    const matches = routes
      .map((r) => ({ r, params: matchSegments(r.segments, pathSegments) }))
      .filter((m): m is { r: Route; params: Record<string, string> } => m.params !== null);

    if (matches.length === 0) throw new AppError('NOT_FOUND', `No route for ${method} ${req.path}`);
    const match = matches.find((m) => m.r.method === method);
    if (!match) {
      const allowed = [...new Set(matches.map((m) => m.r.method))].join(', ');
      return respond(405, errorBody('METHOD_NOT_ALLOWED', `Use ${allowed}`), { allow: allowed });
    }

    const result = await match.r.handler({
      app,
      params: match.params,
      json: () => parseJsonBody(req.body),
      principal: () => app.auth.principalFromHeader(getHeader(req.headers, 'authorization')),
      rawBody: req.body ?? '',
      header: (name) => getHeader(req.headers, name),
    });
    return respond(result.status ?? 200, result.data);
  } catch (err) {
    if (err instanceof AppError) return respond(err.status, errorBody(err.code, err.message));
    app.logError(`Unhandled error for ${req.method} ${req.path}`, err);
    return respond(500, errorBody('INTERNAL', 'Something went wrong'));
  }
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function parseJsonBody(body: string | null | undefined): unknown {
  if (body === null || body === undefined || body.trim() === '') return {};
  try {
    return JSON.parse(body);
  } catch {
    throw new AppError('VALIDATION', 'Request body must be valid JSON');
  }
}

export function getHeader(headers: HttpRequest['headers'], name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

function splitPath(path: string): string[] {
  return path.split('/').filter((s) => s.length > 0);
}

function matchSegments(pattern: string[], actual: string[]): Record<string, string> | null {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i]!;
    const a = actual[i]!;
    if (p.startsWith(':')) {
      try {
        params[p.slice(1)] = decodeURIComponent(a);
      } catch {
        return null;
      }
    } else if (p !== a) {
      return null;
    }
  }
  return params;
}
