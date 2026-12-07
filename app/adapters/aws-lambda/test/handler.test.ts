import { createApp, MemoryRepository } from '@cloudduel/core';
import { describe, expect, it, vi } from 'vitest';
import { loadLambdaConfig } from '../src/config.js';
import { toHttpRequest } from '../src/event.js';
import { createHandler } from '../src/handler.js';
import { apiEvent } from './events.js';

const secret = 'lambda-test-secret-at-least-32-characters';
const makeApp = () =>
  createApp({ repo: new MemoryRepository(), provider: 'aws', jwtSecret: secret, bcryptRounds: 4 });

describe('event conversion', () => {
  it('decodes base64 bodies', () => {
    const req = toHttpRequest(apiEvent('POST', '/api/auth/login', { body: { a: 1 }, base64: true }));
    expect(req).toMatchObject({ method: 'POST', path: '/api/auth/login', body: '{"a":1}' });
  });

  it('passes a missing body as null', () => {
    expect(toHttpRequest(apiEvent('GET', '/api/health')).body).toBeNull();
  });
});

describe('Lambda handler', () => {
  it('serves health with the aws provider header', async () => {
    const handler = createHandler(async () => makeApp());
    const res = await handler(apiEvent('GET', '/api/health'));
    expect(res.statusCode).toBe(200);
    expect(res.headers?.['x-served-by']).toBe('aws');
    expect(JSON.parse(res.body!)).toMatchObject({ status: 'ok', provider: 'aws' });
  });

  it('runs a register → login → me flow', async () => {
    const handler = createHandler(async () => makeApp());
    const user = { email: 'l@example.com', password: 'password123', name: 'Lec', role: 'lecturer' };
    expect((await handler(apiEvent('POST', '/api/auth/register', { body: user }))).statusCode).toBe(201);
    const login = await handler(apiEvent('POST', '/api/auth/login', { body: user, base64: true }));
    const { token } = JSON.parse(login.body!) as { token: string };
    const me = await handler(apiEvent('GET', '/api/auth/me', { token }));
    expect(me.statusCode).toBe(200);
    expect(JSON.parse(me.body!)).toMatchObject({ email: 'l@example.com', role: 'lecturer' });
  });

  it('starts up once and reuses the app', async () => {
    const init = vi.fn(async () => makeApp());
    const handler = createHandler(init);
    await handler(apiEvent('GET', '/api/health'));
    await handler(apiEvent('GET', '/api/health'));
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('returns 503 when startup fails, and retries startup on the next request', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const init = vi.fn<() => Promise<ReturnType<typeof makeApp>>>()
      .mockRejectedValueOnce(new Error('SSM unreachable'))
      .mockImplementation(async () => makeApp());
    const handler = createHandler(init);
    const first = await handler(apiEvent('GET', '/api/health'));
    expect(first.statusCode).toBe(503);
    expect(first.headers?.['x-served-by']).toBe('aws');
    const second = await handler(apiEvent('GET', '/api/health'));
    expect(second.statusCode).toBe(200);
    expect(init).toHaveBeenCalledTimes(2);
    errors.mockRestore();
  });
});

describe('loadLambdaConfig', () => {
  it('requires a table name and a secret source', () => {
    expect(() => loadLambdaConfig({})).toThrow(/DYNAMODB_TABLE/);
    expect(() => loadLambdaConfig({ DYNAMODB_TABLE: 't' })).toThrow(/JWT_SECRET_PARAMETER/);
  });

  it('reads the SSM parameter name and region', () => {
    expect(
      loadLambdaConfig({ DYNAMODB_TABLE: 't', JWT_SECRET_PARAMETER: '/cloudduel/jwt', AWS_REGION: 'eu-north-1' }),
    ).toMatchObject({ tableName: 't', jwtSecretParameter: '/cloudduel/jwt', region: 'eu-north-1', jwtSecret: undefined });
  });
});
