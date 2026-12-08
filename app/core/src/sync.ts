/**
 * Cross-cloud sync (Phase 5). Each cloud writes only to its own database;
 * a replicator reads that database's change stream (DynamoDB Streams or the
 * Cosmos DB change feed) and POSTs the changed records to the OTHER cloud's
 * internal endpoint, POST /api/internal/sync.
 *
 * - Last writer wins: a record replaces the stored copy only if it is newer
 *   (higher version, then later updatedAt, then provider name as tie-break,
 *   so both clouds always pick the same winner).
 * - No loops: replicators forward only records whose originProvider is their
 *   own cloud. A synced record keeps the originProvider of the cloud that
 *   made the change, so the receiving cloud's replicator ignores it.
 * - Authentication: the request body is signed with HMAC-SHA256 using a
 *   secret shared only by the two clouds (SSM Parameter Store / Key Vault).
 *   A timestamp inside the signature limits replay to a 5-minute window.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Poll, SyncMeta, User, Vote } from './types.js';

export type SyncChange = { type: 'user'; record: User } | { type: 'poll'; record: Poll } | { type: 'vote'; record: Vote };

/** applied = stored; stale = we already had this or a newer copy; conflict = unique email/code owned by another record. */
export type SyncOutcome = 'applied' | 'stale' | 'conflict';

export const SYNC_PATH = '/api/internal/sync';
export const SYNC_SIGNATURE_HEADER = 'x-cloudduel-signature';
export const SYNC_TIMESTAMP_HEADER = 'x-cloudduel-timestamp';
export const SYNC_MAX_SKEW_SECONDS = 300;
export const SYNC_MAX_BATCH = 100;

/** True if `incoming` should replace `existing` (deterministic on both clouds). */
export function isNewer(incoming: SyncMeta, existing: SyncMeta): boolean {
  if (incoming.version !== existing.version) return incoming.version > existing.version;
  if (incoming.updatedAt !== existing.updatedAt) return incoming.updatedAt > existing.updatedAt;
  return incoming.originProvider > existing.originProvider;
}

// ---------- validation of incoming changes ----------

const iso = z.iso.datetime({ offset: true });
const meta = {
  updatedAt: iso,
  version: z.number().int().min(1),
  originProvider: z.enum(['aws', 'azure', 'local']),
};
const id = z.string().min(1).max(100);

const userSchema = z.strictObject({
  id,
  email: z.string().min(3).max(254),
  name: z.string().min(1).max(100),
  role: z.enum(['lecturer', 'student']),
  passwordHash: z.string().min(1).max(100),
  createdAt: iso,
  ...meta,
});
const pollSchema = z.strictObject({
  id,
  code: z.string().min(4).max(12),
  ownerId: id,
  question: z.string().min(1).max(300),
  options: z.array(z.strictObject({ id: z.string().min(1).max(20), text: z.string().min(1).max(120) })).min(2).max(10),
  status: z.enum(['draft', 'open', 'closed']),
  createdAt: iso,
  ...meta,
});
const voteSchema = z.strictObject({
  pollId: id,
  studentId: id,
  optionId: z.string().min(1).max(20),
  createdAt: iso,
  ...meta,
});

export const syncBatchSchema = z.object({
  changes: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('user'), record: userSchema }),
        z.object({ type: z.literal('poll'), record: pollSchema }),
        z.object({ type: z.literal('vote'), record: voteSchema }),
      ]),
    )
    .min(1)
    .max(SYNC_MAX_BATCH),
});

// ---------- request signing ----------

export function signSyncBody(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** Check signature and freshness. Constant-time comparison avoids timing leaks. */
export function verifySyncSignature(
  secret: string,
  timestamp: string | undefined,
  signature: string | undefined,
  body: string,
  now: Date,
): boolean {
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > SYNC_MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(signSyncBody(secret, timestamp, body), 'hex');
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

// ---------- sending (used by both replicators) ----------

/** The other cloud answered with an HTTP error. */
export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SyncHttpError';
  }

  /**
   * 400 = the other cloud rejected the records themselves; sending them again
   * cannot help, so replicators log and skip them instead of blocking the
   * stream. Everything else (network errors, 401, 5xx) is retried.
   */
  get permanent(): boolean {
    return this.status === 400;
  }
}

export interface SendSyncOptions {
  /** Base URL of the OTHER cloud's API, e.g. https://xyz.azurewebsites.net */
  targetBaseUrl: string;
  secret: string;
  changes: SyncChange[];
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export interface SyncResponse {
  applied: number;
  stale: number;
  conflict: number;
}

/** POST changes in batches of SYNC_MAX_BATCH. Throws on any non-2xx so the replicator retries. */
export async function sendSyncChanges(options: SendSyncOptions): Promise<SyncResponse> {
  const doFetch = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const total: SyncResponse = { applied: 0, stale: 0, conflict: 0 };
  const url = new URL(SYNC_PATH, options.targetBaseUrl).toString();
  for (let i = 0; i < options.changes.length; i += SYNC_MAX_BATCH) {
    const body = JSON.stringify({ changes: options.changes.slice(i, i + SYNC_MAX_BATCH) });
    const timestamp = String(Math.floor(now().getTime() / 1000));
    const res = await doFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SYNC_TIMESTAMP_HEADER]: timestamp,
        [SYNC_SIGNATURE_HEADER]: signSyncBody(options.secret, timestamp, body),
      },
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    const text = await res.text();
    if (!res.ok) throw new SyncHttpError(res.status, `Sync to ${url} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
    const result = JSON.parse(text) as SyncResponse;
    total.applied += result.applied;
    total.stale += result.stale;
    total.conflict += result.conflict;
  }
  return total;
}
