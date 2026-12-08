import { InvocationContext } from '@azure/functions';
import { createApp, MemoryRepository } from '@cloudduel/core';
import { describe, expect, it, vi } from 'vitest';
import { loadFunctionConfig } from '../src/config.js';
import { createHandler, toHttpRequest } from '../src/handler.js';
import { fnRequest } from './requests.js';

const secret = 'function-test-secret-at-least-32-characters';
const makeApp = () =>
  createApp({ repo: new MemoryRepository(), provider: 'azure', jwtSecret: secret, bcryptRounds: 4 });
const quiet = () => vi.spyOn(console, 'log').mockImplementation(() => {});

describe('request conversion', () => {
  it('extracts path, headers and body', async () => {
    const req = await toHttpRequest(fnRequest('POST', '/api/auth/login', { body: { a: 1 }, token: 't' }));
    expect(req).toMatchObject({ method: 'POST', path: '/api/auth/login', body: '{"a":1}' });
    expect(req.headers.authorization).toBe('Bearer t');
  });

  it('passes no body for GET', async () => {
    expect((await toHttpRequest(fnRequest('GET', '/api/health'))).body).toBeNull();
  });
});

describe('Azure Functions handler', () => {
  it('serves health with the azure provider header', async () => {
    const log = quiet();
    const res = await createHandler(async () => makeApp())(fnRequest('GET', '/api/health'));
    expect(res.status).toBe(200);
    expect((res.headers as Record<string, string>)['x-served-by']).toBe('azure');
    expect(JSON.parse(res.body as string)).toMatchObject({ status: 'ok', provider: 'azure' });
    log.mockRestore();
  });

  it('logs through a real Azure InvocationContext without losing its object', async () => {
    // Regression: calling a detached context.log threw inside the Azure host.
    const res = await createHandler(async () => makeApp())(fnRequest('GET', '/api/health'), new InvocationContext());
    expect(res.status).toBe(200);
  });

  it('runs a register → me flow', async () => {
    const log = quiet();
    const handler = createHandler(async () => makeApp());
    const user = { email: 's@example.com', password: 'password123', name: 'Stu', role: 'student' };
    const reg = await handler(fnRequest('POST', '/api/auth/register', { body: user }));
    expect(reg.status).toBe(201);
    const { token } = JSON.parse(reg.body as string) as { token: string };
    const me = await handler(fnRequest('GET', '/api/auth/me', { token }));
    expect(JSON.parse(me.body as string)).toMatchObject({ email: 's@example.com', role: 'student' });
    log.mockRestore();
  });

  it('returns 503 when startup fails, and retries startup on the next request', async () => {
    const log = quiet();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const init = vi.fn<() => Promise<ReturnType<typeof makeApp>>>()
      .mockRejectedValueOnce(new Error('Cosmos unreachable'))
      .mockImplementation(async () => makeApp());
    const handler = createHandler(init);
    expect((await handler(fnRequest('GET', '/api/health'))).status).toBe(503);
    expect((await handler(fnRequest('GET', '/api/health'))).status).toBe(200);
    expect(init).toHaveBeenCalledTimes(2);
    errors.mockRestore();
    log.mockRestore();
  });
});

describe('loadFunctionConfig', () => {
  const base = { COSMOS_ENDPOINT: 'https://x.documents.azure.com:443/' };

  it('requires a secret source and an endpoint', () => {
    expect(() => loadFunctionConfig(base)).toThrow(/KEY_VAULT_URI/);
    expect(() => loadFunctionConfig({ JWT_SECRET: secret })).toThrow(/COSMOS_ENDPOINT/);
  });

  it('reads the Key Vault settings and uses defaults', () => {
    expect(loadFunctionConfig({ ...base, KEY_VAULT_URI: 'https://v.vault.azure.net/' })).toMatchObject({
      keyVaultUri: 'https://v.vault.azure.net/',
      jwtSecretName: 'jwt-secret',
      jwtSecret: undefined,
      cosmosDatabase: 'cloudduel',
      cosmosContainer: 'items',
      cosmosKey: undefined,
    });
  });
});
