import { describe, expect, it } from 'vitest';
import { createApp, handleHttp, type App, type HttpRequest } from '../src/http.js';
import { MemoryRepository } from '../src/memory-repository.js';
import { TEST_SECRET } from './helpers.js';

function makeApp(repo = new MemoryRepository()) {
  const errors: unknown[] = [];
  const app = createApp({
    repo,
    provider: 'local',
    jwtSecret: TEST_SECRET,
    bcryptRounds: 4,
    logError: (_m, err) => errors.push(err),
  });
  return { app, errors };
}

async function call(app: App, method: string, path: string, body?: unknown, token?: string) {
  const req: HttpRequest = {
    method,
    path,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
  };
  const res = await handleHttp(app, req);
  return { ...res, json: JSON.parse(res.body) as Record<string, any> };
}

async function register(app: App, role: 'lecturer' | 'student', email: string): Promise<string> {
  const res = await call(app, 'POST', '/api/auth/register', { email, password: 'password123', name: email, role });
  expect(res.status).toBe(201);
  return res.json.token as string;
}

describe('HTTP API', () => {
  it('reports health and identifies the provider', async () => {
    const { app } = makeApp();
    const res = await call(app, 'GET', '/api/health');
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: 'ok', database: 'ok', provider: 'local' });
    expect(res.headers['x-served-by']).toBe('local');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('returns 503 from health when the database is unreachable', async () => {
    const repo = new MemoryRepository();
    repo.ping = async () => {
      throw new Error('connection refused');
    };
    const { app } = makeApp(repo);
    const res = await call(app, 'GET', '/api/health');
    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ status: 'unhealthy', database: 'unreachable' });
  });

  it('runs a complete poll through the HTTP API', async () => {
    const { app } = makeApp();
    const lecturer = await register(app, 'lecturer', 'lec@uni.edu');
    const student = await register(app, 'student', 'stu@uni.edu');

    const created = await call(app, 'POST', '/api/polls', { question: 'Best cloud?', options: ['AWS', 'Azure'] }, lecturer);
    expect(created.status).toBe(201);
    const { id, code } = created.json;

    expect((await call(app, 'POST', `/api/polls/${id}/status`, { status: 'open' }, lecturer)).json.status).toBe('open');
    expect((await call(app, 'GET', `/api/join/${code}`, undefined, student)).json.id).toBe(id);
    expect((await call(app, 'POST', `/api/polls/${id}/votes`, { optionId: 'o2' }, student)).status).toBe(200);

    const results = await call(app, 'GET', `/api/polls/${id}/results`, undefined, lecturer);
    expect(results.json).toMatchObject({ totalVotes: 1, options: [{ votes: 0 }, { votes: 1 }] });

    const mine = await call(app, 'GET', '/api/polls', undefined, lecturer);
    expect(mine.json).toHaveLength(1);
  });

  it('returns the current user from /api/auth/me', async () => {
    const { app } = makeApp();
    const token = await register(app, 'student', 'me@uni.edu');
    const res = await call(app, 'GET', '/api/auth/me', undefined, token);
    expect(res.json).toMatchObject({ email: 'me@uni.edu', role: 'student' });
    expect(res.json).not.toHaveProperty('passwordHash');
  });

  it.each([
    ['no token', 'GET', '/api/polls', undefined, 401, 'UNAUTHORIZED'],
    ['unknown route', 'GET', '/api/nope', undefined, 404, 'NOT_FOUND'],
    ['wrong method', 'DELETE', '/api/polls', undefined, 405, 'METHOD_NOT_ALLOWED'],
    ['invalid JSON', 'POST', '/api/auth/login', '{not json', 400, 'VALIDATION'],
  ])('answers %s with %s', async (_label, method, path, body, status, code) => {
    const { app } = makeApp();
    const res = await call(app, method, path, body);
    expect(res.status).toBe(status);
    expect(res.json.error.code).toBe(code);
  });

  it('returns 403 when a student tries to create a poll', async () => {
    const { app } = makeApp();
    const student = await register(app, 'student', 's@uni.edu');
    const res = await call(app, 'POST', '/api/polls', { question: 'Q?', options: ['A', 'B'] }, student);
    expect(res.status).toBe(403);
  });

  it('hides internal error details and logs them instead', async () => {
    const repo = new MemoryRepository();
    repo.getUserByEmail = async () => {
      throw new Error('secret internal detail: table arn:aws:dynamodb:...');
    };
    const { app, errors } = makeApp(repo);
    const res = await call(app, 'POST', '/api/auth/login', { email: 'a@uni.edu', password: 'password123' });
    expect(res.status).toBe(500);
    expect(res.body).not.toContain('secret internal detail');
    expect(errors).toHaveLength(1);
  });

  it('accepts trailing slashes and header names in any case', async () => {
    const { app } = makeApp();
    const token = await register(app, 'lecturer', 'case@uni.edu');
    const res = await handleHttp(app, { method: 'get', path: '/api/polls/', headers: { AUTHORIZATION: `Bearer ${token}` } });
    expect(res.status).toBe(200);
  });
});
