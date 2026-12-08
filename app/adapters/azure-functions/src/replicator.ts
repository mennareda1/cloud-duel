/**
 * Azure -> AWS replicator (Phase 5). A Cosmos DB trigger on the change feed:
 * every time a document in the "items" container is created or replaced,
 * the Functions host hands it to this function (in batches), and it POSTs the
 * changes made ON AZURE to AWS's signed sync endpoint.
 *
 * - Only records whose originProvider is 'azure' are sent, so records that
 *   came from AWS through the sync are not echoed back.
 * - The trigger keeps its position in the "leases" container. If AWS cannot
 *   be reached, the function throws and the retry policy in index.ts runs
 *   the same batch again. Duplicates are harmless ('stale' on AWS).
 */
import type { InvocationContext } from '@azure/functions';
import { sendSyncChanges, SyncHttpError, type SyncChange } from '@cloudduel/core';
import { syncChangeFromDocument } from '@cloudduel/storage-cosmos';

export interface ReplicatorDeps {
  targetBaseUrl: () => string;
  secret: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

/** Pick the changes this cloud made from a change-feed batch. Exported for tests. */
export function changesFromFeed(documents: unknown[]): SyncChange[] {
  const changes: SyncChange[] = [];
  for (const doc of documents) {
    if (typeof doc !== 'object' || doc === null) continue;
    const change = syncChangeFromDocument(doc as { type?: unknown; data?: unknown });
    if (change && change.record.originProvider === 'azure') changes.push(change);
  }
  return changes;
}

export function createReplicator(deps: ReplicatorDeps): (documents: unknown[], context: InvocationContext) => Promise<void> {
  return async (documents, context) => {
    const changes = changesFromFeed(documents);
    if (changes.length === 0) return;
    const started = Date.now();
    let result;
    try {
      result = await sendSyncChanges({
        targetBaseUrl: deps.targetBaseUrl(),
        secret: await deps.secret(),
        changes,
        ...(deps.fetchImpl && { fetchImpl: deps.fetchImpl }),
      });
    } catch (err) {
      if (err instanceof SyncHttpError && err.permanent) {
        context.error('Sync batch rejected as invalid; skipped (not retried)', err.message);
        return;
      }
      throw err; // retried
    }
    context.log(JSON.stringify({ sync: 'azure->aws', documents: documents.length, sent: changes.length, ...result, ms: Date.now() - started }));
  };
}
