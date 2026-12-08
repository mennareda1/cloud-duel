/**
 * AWS -> Azure replicator (Phase 5). A second Lambda function, triggered by
 * DynamoDB Streams: every time an item in the table is written, AWS hands the
 * new item to this function (in batches), and it POSTs the changes made ON
 * AWS to Azure's signed sync endpoint.
 *
 * - Only records whose originProvider is 'aws' are sent. Records that came
 *   from Azure through the sync are skipped, so nothing loops back.
 * - If Azure cannot be reached, the function throws; Lambda then retries the
 *   same batch (Terraform limits the retries and the record age). Sending the
 *   same change twice is harmless: Azure answers 'stale' the second time.
 */
import { sendSyncChanges, SyncHttpError, type SyncChange } from '@cloudduel/core';
import { syncChangeFromItem } from '@cloudduel/storage-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
import type { DynamoDBStreamEvent } from 'aws-lambda';
import { loadSecretFromSsm } from './secrets.js';

export interface ReplicatorDeps {
  targetBaseUrl: string;
  secret: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

/** Pick the changes this cloud made from a stream batch. Exported for tests. */
export function changesFromStream(event: DynamoDBStreamEvent): SyncChange[] {
  const changes: SyncChange[] = [];
  for (const record of event.Records) {
    const image = record.dynamodb?.NewImage; // missing for deletes (we never delete records)
    if (!image) continue;
    // Stream images use the same JSON shape as the DynamoDB API; only the TypeScript types differ.
    const item = unmarshall(image as Parameters<typeof unmarshall>[0]);
    const change = syncChangeFromItem(item);
    if (change && change.record.originProvider === 'aws') changes.push(change);
  }
  return changes;
}

export function createReplicator(deps: ReplicatorDeps): (event: DynamoDBStreamEvent) => Promise<void> {
  return async (event) => {
    const changes = changesFromStream(event);
    if (changes.length === 0) return;
    const started = Date.now();
    let result;
    try {
      result = await sendSyncChanges({
        targetBaseUrl: deps.targetBaseUrl,
        secret: await deps.secret(),
        changes,
        ...(deps.fetchImpl && { fetchImpl: deps.fetchImpl }),
      });
    } catch (err) {
      if (err instanceof SyncHttpError && err.permanent) {
        console.error('Sync batch rejected as invalid; skipped (not retried)', err.message);
        return;
      }
      throw err; // retried
    }
    console.log(JSON.stringify({ sync: 'aws->azure', records: event.Records.length, sent: changes.length, ...result, ms: Date.now() - started }));
  };
}

let cachedSecret: Promise<string> | undefined;

export const replicator = createReplicator({
  targetBaseUrl: process.env.SYNC_TARGET_URL ?? '',
  secret: () => {
    const name = process.env.SYNC_SECRET_PARAMETER;
    if (!process.env.SYNC_TARGET_URL || !name) {
      return Promise.reject(new Error('SYNC_TARGET_URL and SYNC_SECRET_PARAMETER must be set'));
    }
    cachedSecret ??= loadSecretFromSsm(name, process.env.AWS_REGION ?? 'us-east-1').catch((err: unknown) => {
      cachedSecret = undefined; // retry on the next batch
      throw err;
    });
    return cachedSecret;
  },
});
