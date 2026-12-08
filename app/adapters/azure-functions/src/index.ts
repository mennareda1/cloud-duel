/**
 * Azure Functions entry point (Node.js v4 programming model).
 *
 * 1. "api": ONE HTTP function that receives every /api/... request; routing
 *    then happens in the shared core, exactly as on AWS. host.json sets
 *    routePrefix to "", so the URL is /api/..., not /api/api/...
 * 2. "sync": a Cosmos DB change-feed trigger that replicates Azure-made
 *    changes to AWS. Registered only when SYNC_TARGET_URL is set (in Azure,
 *    by Terraform), so local runs need no change feed.
 */
import { app } from '@azure/functions';
import { handler } from './handler.js';
import { createReplicator } from './replicator.js';
import { loadSecretFromKeyVault } from './secrets.js';

app.http('api', {
  route: 'api/{*path}',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
  authLevel: 'anonymous', // our own JWT login protects the endpoints
  handler,
});

const env = process.env;
if (env.SYNC_TARGET_URL) {
  let secret: Promise<string> | undefined;
  app.cosmosDB('sync', {
    // "COSMOS" = the app settings COSMOS__accountEndpoint, COSMOS__credential
    // and COSMOS__clientId: the managed identity, no keys.
    connection: 'COSMOS',
    databaseName: env.COSMOS_DATABASE ?? 'cloudduel',
    containerName: env.COSMOS_CONTAINER ?? 'items',
    leaseContainerName: 'leases', // created by Terraform (the identity cannot create containers)
    createLeaseContainerIfNotExists: false,
    feedPollDelay: 2000, // ms between change-feed checks when idle (~1 RU each)
    maxItemsPerInvocation: 100,
    // If AWS is down, keep retrying (every 2 s, slowing to every 5 min) so no
    // change is lost; the sync then catches up when AWS is back.
    retry: { strategy: 'exponentialBackoff', maxRetryCount: -1, minimumInterval: 2000, maximumInterval: 300000 },
    handler: createReplicator({
      targetBaseUrl: () => env.SYNC_TARGET_URL!,
      secret: () =>
        (secret ??= loadSecretFromKeyVault(env.KEY_VAULT_URI ?? '', env.SYNC_SECRET_NAME ?? 'sync-secret').catch((err: unknown) => {
          secret = undefined; // retry on the next batch
          throw err;
        })),
    }),
  });
}

export { handler };
