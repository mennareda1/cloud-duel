/**
 * AWS Lambda entry point. Terraform points the function at "index.handler"
 * (the bundled file is index.mjs, see scripts/bundle.mjs).
 *
 * Startup work (reading the secret, creating the database client) happens
 * once per Lambda instance, on its first request (the "cold start"). Later
 * requests to the same instance reuse it.
 */
import { createApp, handleHttp, type App } from '@cloudduel/core';
import { DynamoRepository } from '@cloudduel/storage-dynamodb';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { loadLambdaConfig } from './config.js';
import { toHttpRequest, toLambdaResult } from './event.js';
import { loadSecretFromSsm } from './secrets.js';

export type LambdaHandler = (event: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>;

/** Builds a handler around an async startup function. Exported for tests. */
export function createHandler(init: () => Promise<App>): LambdaHandler {
  let appPromise: Promise<App> | undefined;

  return async (event) => {
    const started = Date.now();
    // If startup fails (e.g. SSM unreachable), forget the failure so the next request retries.
    appPromise ??= init().catch((err: unknown) => {
      appPromise = undefined;
      throw err;
    });

    let app: App;
    try {
      app = await appPromise;
    } catch (err) {
      console.error('Startup failed', err);
      // 503 tells the Cloudflare router this provider is unavailable, so it can fail over.
      return {
        statusCode: 503,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-served-by': 'aws' },
        body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Service is starting or misconfigured' } }),
      };
    }

    const req = toHttpRequest(event);
    const res = await handleHttp(app, req);
    // One short line per request in CloudWatch Logs (no headers or bodies: they may hold tokens or passwords).
    console.log(JSON.stringify({ method: req.method, path: req.path, status: res.status, ms: Date.now() - started }));
    return toLambdaResult(res);
  };
}

async function initFromEnvironment(): Promise<App> {
  const config = loadLambdaConfig(process.env);
  const [jwtSecret, syncSecret] = await Promise.all([
    config.jwtSecretParameter ? loadSecretFromSsm(config.jwtSecretParameter, config.region) : config.jwtSecret!,
    config.syncSecretParameter ? loadSecretFromSsm(config.syncSecretParameter, config.region) : config.syncSecret,
  ]);
  const repo = DynamoRepository.create({
    tableName: config.tableName,
    region: config.region,
    ...(config.dynamoEndpoint && { endpoint: config.dynamoEndpoint }),
  });
  return createApp({ repo, provider: 'aws', jwtSecret, ...(syncSecret && { syncSecret }) });
}

export const handler: LambdaHandler = createHandler(initFromEnvironment);
