/**
 * The HTTP handler: converts an Azure Functions request to the shared
 * HttpRequest, calls handleHttp, and converts the answer back.
 *
 * Startup (reading settings, creating the Cosmos DB client) happens once per
 * instance, on its first request (the "cold start").
 */
import type { HttpRequest as FunctionRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { createApp, handleHttp, type App, type HttpRequest } from '@cloudduel/core';
import { CosmosRepository } from '@cloudduel/storage-cosmos';
import { loadFunctionConfig } from './config.js';
import { loadSecretFromKeyVault } from './secrets.js';

export type FunctionHandler = (request: FunctionRequest, context?: InvocationContext) => Promise<HttpResponseInit>;

export async function toHttpRequest(request: FunctionRequest): Promise<HttpRequest> {
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  return {
    method: request.method,
    path: new URL(request.url).pathname,
    headers,
    body: hasBody ? await request.text() : null,
  };
}

/** Builds a handler around an async startup function. Exported for tests. */
export function createHandler(init: () => Promise<App>): FunctionHandler {
  let appPromise: Promise<App> | undefined;

  return async (request, context) => {
    const started = Date.now();
    appPromise ??= init().catch((err: unknown) => {
      appPromise = undefined; // retry startup on the next request
      throw err;
    });

    let app: App;
    try {
      app = await appPromise;
    } catch (err) {
      (context?.error ?? console.error)('Startup failed', err);
      // 503 tells the Cloudflare router this provider is unavailable, so it can fail over.
      return {
        status: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-served-by': 'azure' },
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Service is starting or misconfigured' } }),
      };
    }

    const req = await toHttpRequest(request);
    const res = await handleHttp(app, req);
    // One short line per request in Application Insights (no headers or bodies).
    const line = JSON.stringify({ method: req.method, path: req.path, status: res.status, ms: Date.now() - started });
    // Call log ON the context: a detached context.log loses its object and throws.
    if (context) context.log(line);
    else console.log(line);
    return { status: res.status, headers: res.headers, body: res.body };
  };
}

async function initFromEnvironment(): Promise<App> {
  const config = loadFunctionConfig(process.env);
  const vault = config.keyVaultUri;
  const [jwtSecret, syncSecret] = await Promise.all([
    vault ? loadSecretFromKeyVault(vault, config.jwtSecretName) : config.jwtSecret!,
    vault && config.syncSecretName ? loadSecretFromKeyVault(vault, config.syncSecretName) : config.syncSecret,
  ]);
  const repo = CosmosRepository.create({
    endpoint: config.cosmosEndpoint,
    databaseId: config.cosmosDatabase,
    containerId: config.cosmosContainer,
    ...(config.cosmosKey && { key: config.cosmosKey }),
  });
  return createApp({ repo, provider: 'azure', jwtSecret, ...(syncSecret && { syncSecret }) });
}

export const handler: FunctionHandler = createHandler(initFromEnvironment);
