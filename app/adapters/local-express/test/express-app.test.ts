import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp, MemoryRepository } from '@cloudduel/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createExpressApp } from '../src/express-app.js';

const secret = 'express-test-secret-at-least-32-characters';
let server: Server;
let base: string;

beforeAll(async () => {
  const app = createApp({ repo: new MemoryRepository(), provider: 'local', jwtSecret: secret, bcryptRounds: 4 });
  server = createExpressApp(app).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('Express adapter', () => {
  it('serves the health endpoint with provider header', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-served-by')).toBe('local');
    expect(res.headers.get('x-powered-by')).toBeNull();
    expect(await res.json()).toMatchObject({ status: 'ok' });
  });

  it('passes the body and Authorization header through', async () => {
    const reg = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'x@uni.edu', password: 'password123', name: 'X', role: 'lecturer' }),
    });
    expect(reg.status).toBe(201);
    const { token } = (await reg.json()) as { token: string };

    const me = await fetch(`${base}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } });
    expect(await me.json()).toMatchObject({ email: 'x@uni.edu' });
  });

  it('rejects bodies over 100 KB with 413', async () => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', body: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
  });
});

describe('loadConfig', () => {
  it('requires a strong JWT secret', () => {
    expect(() => loadConfig({ JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('applies defaults', () => {
    expect(loadConfig({ JWT_SECRET: secret })).toMatchObject({ port: 3000, provider: 'local', tableName: 'cloudduel' });
  });

  it('rejects an unknown provider', () => {
    expect(() => loadConfig({ JWT_SECRET: secret, PROVIDER: 'gcp' })).toThrow(/PROVIDER/);
  });
});
