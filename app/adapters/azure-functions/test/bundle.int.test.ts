/**
 * Integration test: loads the BUILT bundle (dist/function/index.mjs, the code
 * that is uploaded to Azure) and runs a full lecturer/student flow against the
 * Cosmos DB emulator. Start the emulator first with:  npm run cosmos:up
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCosmosClient, ensureContainer, type CosmosRepositoryOptions } from '@cloudduel/storage-cosmos';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FunctionHandler } from '../src/handler.js';
import { fnRequest } from './requests.js';

// The emulator's well-known key, published in Microsoft's documentation. Not a secret.
const EMULATOR_KEY = 'C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==';
const bundlePath = join(import.meta.dirname, '..', 'dist', 'function', 'index.mjs');
const db: CosmosRepositoryOptions = {
  endpoint: process.env.COSMOS_ENDPOINT ?? 'http://localhost:8081',
  key: EMULATOR_KEY,
  databaseId: 'cloudduel-test',
  containerId: `fn-${randomUUID()}`,
};
let handler: FunctionHandler;

beforeAll(async () => {
  if (!existsSync(bundlePath)) throw new Error('Bundle missing: run "npm run build -w @cloudduel/azure-functions" first');
  try {
    await ensureContainer(db, 5);
  } catch (err) {
    throw new Error(`Cannot reach the Cosmos DB emulator at ${db.endpoint}. Start it with "npm run cosmos:up". (${String(err)})`);
  }
  Object.assign(process.env, {
    COSMOS_ENDPOINT: db.endpoint,
    COSMOS_KEY: EMULATOR_KEY,
    COSMOS_DATABASE: db.databaseId,
    COSMOS_CONTAINER: db.containerId,
    JWT_SECRET: 'bundle-test-secret-at-least-32-characters',
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // "not running in the Functions host" notice
  ({ handler } = (await import(pathToFileURL(bundlePath).href)) as { handler: FunctionHandler });
}, 60_000);

afterAll(async () => {
  vi.restoreAllMocks();
  const client = createCosmosClient(db);
  await client.database(db.databaseId).container(db.containerId).delete().catch(() => {});
  client.dispose();
});

async function call(method: string, path: string, options: { body?: unknown; token?: string } = {}) {
  const res = await handler(fnRequest(method, path, options));
  return {
    status: res.status,
    headers: (res.headers ?? {}) as Record<string, string>,
    json: JSON.parse((res.body as string) ?? 'null') as any,
  };
}

describe('bundled Function against the Cosmos DB emulator', () => {
  it('reports healthy, with the database reachable', async () => {
    const res = await call('GET', '/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-served-by']).toBe('azure');
    expect(res.json).toMatchObject({ status: 'ok', database: 'ok' });
  });

  it('runs the full poll flow', async () => {
    const lecturer = await call('POST', '/api/auth/register', {
      body: { email: 'lec@example.com', password: 'password123', name: 'Lecturer', role: 'lecturer' },
    });
    expect(lecturer.status).toBe(201);
    const lt = lecturer.json.token as string;
    const poll = await call('POST', '/api/polls', { token: lt, body: { question: 'Best cloud?', options: ['AWS', 'Azure'] } });
    expect(poll.status).toBe(201);
    const pollId = poll.json.id as string;
    expect((await call('POST', `/api/polls/${pollId}/status`, { token: lt, body: { status: 'open' } })).status).toBe(200);

    const student = await call('POST', '/api/auth/register', {
      body: { email: 'stu@example.com', password: 'password123', name: 'Student', role: 'student' },
    });
    const st = student.json.token as string;
    expect((await call('GET', `/api/join/${poll.json.code}`, { token: st })).status).toBe(200);
    expect((await call('POST', `/api/polls/${pollId}/votes`, { token: st, body: { optionId: 'o2' } })).status).toBe(200);
    const results = await call('GET', `/api/polls/${pollId}/results`, { token: lt });
    expect(results.json).toMatchObject({ totalVotes: 1, options: [{ votes: 0 }, { votes: 1 }] });
  });

  it('rejects a duplicate email with 409', async () => {
    const body = { email: 'dup@example.com', password: 'password123', name: 'Dup', role: 'student' };
    expect((await call('POST', '/api/auth/register', { body })).status).toBe(201);
    expect((await call('POST', '/api/auth/register', { body })).status).toBe(409);
  });
});
