/**
 * Browser client for the CloudDuel API (see docs/api.md).
 * All requests go to the same origin under /api: the Vite dev server locally,
 * the Cloudflare Worker in production.
 */
import type { Poll, PollResults, PublicUser, Role, Vote } from '@cloudduel/core';
import type { EdgeStatus } from '@cloudduel/edge';

export type { EdgeStatus, Poll, PollResults, PublicUser, Role, Vote };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Facts about each finished request; shown in the header and used by the dashboard. */
export interface RequestInfo {
  method: string;
  path: string;
  status: number;
  ms: number;
  provider: string | null; // X-Served-By header
  at: number;
}

const listeners = new Set<(info: RequestInfo) => void>();
export function onRequest(listener: (info: RequestInfo) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Connection health as the app sees it: 'trouble' after a request could not
 * reach any cloud (network error, timeout, 502/503/504), 'ok' again after the
 * next successful response. Drives the "Reconnecting…" banner.
 */
export type ConnectionState = 'ok' | 'trouble';
let connection: ConnectionState = 'ok';
const connectionListeners = new Set<(state: ConnectionState) => void>();
export function onConnectionChange(listener: (state: ConnectionState) => void): () => void {
  connectionListeners.add(listener);
  return () => connectionListeners.delete(listener);
}
export const getConnectionState = (): ConnectionState => connection;
function setConnection(state: ConnectionState): void {
  if (state === connection) return;
  connection = state;
  connectionListeners.forEach((l) => l(state));
}
const isUnreachable = (status: number) => status === 0 || status === 502 || status === 503 || status === 504;

const REQUEST_TIMEOUT_MS = 12_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const TOKEN_KEY = 'cloudduel.token';
export const tokenStore = {
  get: (): string | null => localStorage.getItem(TOKEN_KEY),
  set: (token: string | null) => (token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY)),
};

let onUnauthorized: (() => void) | null = null;
/** Called when a logged-in request gets 401 (token expired): the app logs out. */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  // Reads are safe to repeat, so a GET that cannot reach the server is retried once.
  const attempts = method === 'GET' ? 2 : 1;
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await requestOnce<T>(method, path, body);
      setConnection('ok');
      return result;
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      if (!isUnreachable(status)) setConnection('ok'); // the server answered (e.g. 400/404)
      if (!isUnreachable(status) || attempt >= attempts) {
        if (isUnreachable(status)) setConnection('trouble');
        throw err;
      }
      await sleep(600);
    }
  }
}

async function requestOnce<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = tokenStore.get();
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  const started = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      signal: controller.signal,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK',
      controller.signal.aborted
        ? 'The server took too long to answer. Please try again.'
        : 'Cannot reach the server. Check your connection and try again.',
    );
  } finally {
    clearTimeout(timeout);
  }
  const info: RequestInfo = {
    method,
    path,
    status: res.status,
    ms: Math.round(performance.now() - started),
    provider: res.headers.get('x-served-by'),
    at: Date.now(),
  };
  listeners.forEach((l) => l(info));

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON response, e.g. a proxy error page
  }
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    const fallback = isUnreachable(res.status)
      ? 'Both clouds are busy or unreachable right now. Retrying usually helps.'
      : `Request failed (${res.status})`;
    throw new ApiError(res.status, err?.code ?? `HTTP_${res.status}`, err?.message ?? fallback);
  }
  return data as T;
}

/** Edge router status for the dashboard. Not counted as API traffic. */
export async function fetchEdgeStatus(): Promise<EdgeStatus> {
  let res: Response;
  try {
    res = await fetch('/edge/status', { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    setConnection('trouble');
    throw new ApiError(0, 'NETWORK', 'Cannot reach the edge router.');
  }
  setConnection('ok');
  if (!res.ok) throw new ApiError(res.status, `HTTP_${res.status}`, `Edge status unavailable (${res.status})`);
  return (await res.json()) as EdgeStatus;
}

export interface AuthResult {
  user: PublicUser;
  token: string;
}

export const api = {
  register: (input: { email: string; password: string; name: string; role: Role }) =>
    request<AuthResult>('POST', '/auth/register', input),
  login: (input: { email: string; password: string }) => request<AuthResult>('POST', '/auth/login', input),
  me: () => request<PublicUser>('GET', '/auth/me'),

  listPolls: () => request<Poll[]>('GET', '/polls'),
  createPoll: (input: { question: string; options: string[] }) => request<Poll>('POST', '/polls', input),
  getPoll: (id: string) => request<Poll>('GET', `/polls/${encodeURIComponent(id)}`),
  setStatus: (id: string, status: 'open' | 'closed') =>
    request<Poll>('POST', `/polls/${encodeURIComponent(id)}/status`, { status }),
  join: (code: string) => request<Poll>('GET', `/join/${encodeURIComponent(code)}`),
  vote: (id: string, optionId: string) => request<Vote>('POST', `/polls/${encodeURIComponent(id)}/votes`, { optionId }),
  results: (id: string) => request<PollResults>('GET', `/polls/${encodeURIComponent(id)}/results`),
};
