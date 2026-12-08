import { describe, expect, it } from 'vitest';
import { createApp, handleHttp } from '../src/http.js';
import { MemoryRepository } from '../src/memory-repository.js';
import {
  isNewer,
  sendSyncChanges,
  signSyncBody,
  SYNC_PATH,
  SYNC_SIGNATURE_HEADER,
  SYNC_TIMESTAMP_HEADER,
  verifySyncSignature,
  type SyncChange,
} from '../src/sync.js';
import { makePoll, makeUser, makeVote } from '../src/testing/repository-contract.js';
import { TEST_SECRET } from './helpers.js';

const SYNC_SECRET = 'sync-secret-for-tests-only-0123456789';
const NOW = new Date('2026-01-01T00:10:00.000Z');
const ts = String(Math.floor(NOW.getTime() / 1000));

function makeApp(syncSecret: string | null = SYNC_SECRET) {
  const repo = new MemoryRepository();
  const errors: unknown[] = [];
  const app = createApp({
    repo,
    provider: 'azure',
    jwtSecret: TEST_SECRET,
    bcryptRounds: 4,
    now: () => NOW,
    logError: (_m, err) => errors.push(err),
    ...(syncSecret && { syncSecret }),
  });
  return { app, repo, errors };
}

function signedRequest(body: string, secret = SYNC_SECRET, timestamp = ts) {
  return {
    method: 'POST',
    path: SYNC_PATH,
    headers: { [SYNC_TIMESTAMP_HEADER]: timestamp, [SYNC_SIGNATURE_HEADER]: signSyncBody(secret, timestamp, body) },
    body,
  };
}

describe('isNewer', () => {
  const base = { version: 2, updatedAt: '2026-01-01T00:00:00.000Z', originProvider: 'aws' as const };
  it('prefers the higher version, then the later time, then a fixed provider order', () => {
    expect(isNewer({ ...base, version: 3 }, base)).toBe(true);
    expect(isNewer({ ...base, version: 1, updatedAt: '2027-01-01T00:00:00.000Z' }, base)).toBe(false);
    expect(isNewer({ ...base, updatedAt: '2026-01-01T00:00:01.000Z' }, base)).toBe(true);
    expect(isNewer({ ...base, originProvider: 'azure' }, base)).toBe(true);
    expect(isNewer(base, { ...base, originProvider: 'azure' })).toBe(false);
    expect(isNewer(base, base)).toBe(false);
  });
});

describe('sync signatures', () => {
  const body = '{"changes":[]}';
  const sig = signSyncBody(SYNC_SECRET, ts, body);
  it('accepts a correct, fresh signature', () => {
    expect(verifySyncSignature(SYNC_SECRET, ts, sig, body, NOW)).toBe(true);
  });
  it('rejects a wrong secret, a changed body, a missing header or an old timestamp', () => {
    expect(verifySyncSignature('other-secret', ts, sig, body, NOW)).toBe(false);
    expect(verifySyncSignature(SYNC_SECRET, ts, sig, body + ' ', NOW)).toBe(false);
    expect(verifySyncSignature(SYNC_SECRET, undefined, sig, body, NOW)).toBe(false);
    expect(verifySyncSignature(SYNC_SECRET, ts, 'abc', body, NOW)).toBe(false);
    const old = String(Number(ts) - 301);
    expect(verifySyncSignature(SYNC_SECRET, old, signSyncBody(SYNC_SECRET, old, body), body, NOW)).toBe(false);
  });
});

describe(`POST ${SYNC_PATH}`, () => {
  it('applies a signed batch and counts the outcomes', async () => {
    const { app, repo } = makeApp();
    const user = makeUser({ originProvider: 'aws' });
    const poll = makePoll({ ownerId: user.id, originProvider: 'aws' });
    const vote = makeVote({ pollId: poll.id, originProvider: 'aws' });
    const changes: SyncChange[] = [
      { type: 'user', record: user },
      { type: 'poll', record: poll },
      { type: 'vote', record: vote },
      { type: 'vote', record: vote },
    ];
    const res = await handleHttp(app, signedRequest(JSON.stringify({ changes })));
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ applied: 3, stale: 1, conflict: 0 });
    expect(await repo.getUserByEmail(user.email)).toEqual(user);
    expect(await repo.listVotes(poll.id)).toEqual([vote]);
  });

  it('rejects unsigned or wrongly signed requests with 401 and stores nothing', async () => {
    const { app, repo } = makeApp();
    const user = makeUser();
    const body = JSON.stringify({ changes: [{ type: 'user', record: user }] });
    const unsigned = await handleHttp(app, { method: 'POST', path: SYNC_PATH, headers: {}, body });
    const forged = await handleHttp(app, signedRequest(body, 'guessed-secret'));
    expect(unsigned.status).toBe(401);
    expect(forged.status).toBe(401);
    expect(await repo.getUserById(user.id)).toBeNull();
  });

  it('validates records even when signed', async () => {
    const { app } = makeApp();
    const bad = JSON.stringify({ changes: [{ type: 'user', record: { id: 'x', role: 'admin' } }] });
    const res = await handleHttp(app, signedRequest(bad));
    expect(res.status).toBe(400);
  });

  it('does not exist when no sync secret is configured', async () => {
    const { app } = makeApp(null);
    const res = await handleHttp(app, signedRequest('{"changes":[]}'));
    expect(res.status).toBe(404);
  });
});

describe('sendSyncChanges', () => {
  it('signs each batch so the receiving app accepts it', async () => {
    const { app, repo } = makeApp();
    const votes = Array.from({ length: 150 }, () => makeVote({ originProvider: 'aws' }));
    const calls: string[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push(url);
      const res = await handleHttp(app, {
        method: 'POST',
        path: new URL(url).pathname,
        headers: init.headers as Record<string, string>,
        body: init.body as string,
      });
      return new Response(res.body, { status: res.status });
    }) as unknown as typeof fetch;

    const result = await sendSyncChanges({
      targetBaseUrl: 'https://azure.example.net',
      secret: SYNC_SECRET,
      changes: votes.map((record) => ({ type: 'vote', record })),
      fetchImpl: fakeFetch,
      now: () => NOW,
    });
    expect(result).toEqual({ applied: 150, stale: 0, conflict: 0 });
    expect(calls).toEqual([`https://azure.example.net${SYNC_PATH}`, `https://azure.example.net${SYNC_PATH}`]);
    expect(await repo.listVotes(votes[0]!.pollId)).toHaveLength(1);
  });

  it('throws on an error response so the replicator retries', async () => {
    const fakeFetch = (async () => new Response('{"error":{}}', { status: 503 })) as unknown as typeof fetch;
    await expect(
      sendSyncChanges({
        targetBaseUrl: 'https://azure.example.net',
        secret: SYNC_SECRET,
        changes: [{ type: 'vote', record: makeVote() }],
        fetchImpl: fakeFetch,
      }),
    ).rejects.toThrow(/HTTP 503/);
  });
});
