/**
 * Integration test: loads the BUILT bundle (dist/lambda/index.mjs, the exact
 * file that is uploaded to AWS) and runs a full lecturer/student flow against
 * DynamoDB Local. Start DynamoDB Local first with:  npm run db:up
 * (npm run test:integration builds the bundle before running this.)
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { ensureTable } from '@cloudduel/storage-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LambdaHandler } from '../src/handler.js';
import { apiEvent } from './events.js';

const bundlePath = join(import.meta.dirname, '..', 'dist', 'lambda', 'index.mjs');
const endpoint = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
const tableName = `cloudduel-lambda-test-${randomUUID()}`;
let handler: LambdaHandler;

beforeAll(async () => {
  if (!existsSync(bundlePath)) throw new Error('Bundle missing: run "npm run build -w @cloudduel/aws-lambda" first');
  try {
    await ensureTable({ tableName, endpoint, region: 'local' }, 3);
  } catch (err) {
    throw new Error(`Cannot reach DynamoDB Local at ${endpoint}. Start it with "npm run db:up". (${String(err)})`);
  }
  // The handler reads these on its first request, like Lambda environment variables.
  process.env.DYNAMODB_TABLE = tableName;
  process.env.DYNAMODB_ENDPOINT = endpoint;
  process.env.AWS_REGION = 'local';
  process.env.JWT_SECRET = 'bundle-test-secret-at-least-32-characters';
  ({ handler } = (await import(pathToFileURL(bundlePath).href)) as { handler: LambdaHandler });
}, 60_000);

afterAll(async () => {
  const client = new DynamoDBClient({ endpoint, region: 'local', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
  await client.send(new DeleteTableCommand({ TableName: tableName })).catch(() => {});
  client.destroy();
});

async function call(method: string, path: string, options: { body?: unknown; token?: string } = {}) {
  const res = await handler(apiEvent(method, path, options));
  return { status: res.statusCode, headers: res.headers ?? {}, json: JSON.parse(res.body ?? 'null') as any };
}

describe('bundled Lambda against DynamoDB Local', () => {
  it('reports healthy, with the database reachable', async () => {
    const res = await call('GET', '/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-served-by']).toBe('aws');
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
    const joined = await call('GET', `/api/join/${poll.json.code}`, { token: st });
    expect(joined.status).toBe(200);

    expect((await call('POST', `/api/polls/${pollId}/votes`, { token: st, body: { optionId: 'o2' } })).status).toBe(200);
    const results = await call('GET', `/api/polls/${pollId}/results`, { token: lt });
    expect(results.json).toMatchObject({ totalVotes: 1, options: [{ votes: 0 }, { votes: 1 }] });
  });

  it('returns errors in the shared format', async () => {
    const res = await call('GET', '/api/polls');
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe('UNAUTHORIZED');
  });
});
