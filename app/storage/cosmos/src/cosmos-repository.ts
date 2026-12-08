/**
 * Cosmos DB (API for NoSQL) implementation of the Repository.
 *
 * One container, partition key "/pk". Every document has the form
 *   { id, pk, type, data }   where `data` is the stored record (User, Poll, Vote)
 * so the records' own `id` fields never clash with Cosmos DB's `id`.
 *
 *  Document        pk                  id
 *  ─────────────   ─────────────────   ──────────────────
 *  User            user:<userId>       user
 *  Email lock      email:<email>       email
 *  Poll            poll:<pollId>       poll
 *  Join-code lock  code:<code>         code
 *  Vote            poll:<pollId>       vote:<studentId>
 *
 * Votes share their poll's partition, so listing a poll's votes reads one
 * partition. Cosmos DB "create" fails with 409 if (pk, id) already exists,
 * which makes the lock documents enforce unique emails and join codes.
 *
 * Difference from DynamoDB: Cosmos DB transactions only cover ONE partition,
 * and a user and its email lock live in different partitions. So the lock is
 * written first, then the record; if the record fails, the lock is removed.
 */
import { CosmosClient, type Container, type CosmosClientOptions, type PartitionKeyDefinition } from '@azure/cosmos';
import { DefaultAzureCredential } from '@azure/identity';
import {
  AppError,
  isNewer,
  type Poll,
  type Repository,
  type SyncChange,
  type SyncOutcome,
  type User,
  type Vote,
} from '@cloudduel/core';

export interface CosmosRepositoryOptions {
  /** e.g. https://<account>.documents.azure.com:443/ or http://localhost:8081 (emulator) */
  endpoint: string;
  databaseId: string;
  containerId: string;
  /**
   * Account key: ONLY for the local emulator (its key is public). In Azure,
   * leave it out: the Function App's managed identity is used instead, and
   * key access is disabled on the account.
   */
  key?: string;
}

/** Must match infra/modules/azure_app (Terraform). */
export const partitionKeyDefinition: PartitionKeyDefinition = { paths: ['/pk'] };

interface Doc<T> {
  id: string;
  pk: string;
  type: 'user' | 'emailLock' | 'poll' | 'codeLock' | 'vote';
  data: T;
}

const ids = {
  user: (id: string) => ({ pk: `user:${id}`, id: 'user' }),
  email: (email: string) => ({ pk: `email:${email}`, id: 'email' }),
  poll: (id: string) => ({ pk: `poll:${id}`, id: 'poll' }),
  code: (code: string) => ({ pk: `code:${code}`, id: 'code' }),
  vote: (pollId: string, studentId: string) => ({ pk: `poll:${pollId}`, id: `vote:${studentId}` }),
};

export class CosmosRepository implements Repository {
  constructor(private readonly container: Container) {}

  static create(options: CosmosRepositoryOptions): CosmosRepository {
    return new CosmosRepository(createCosmosClient(options).database(options.databaseId).container(options.containerId));
  }

  /** A point read of a document that does not exist: 1 RU, and proves the database answers. */
  async ping(): Promise<void> {
    await this.container.item('health', 'health').read();
  }

  // ---------- users ----------

  async createUser(user: User): Promise<void> {
    await this.createWithLock(
      { ...ids.email(user.email), type: 'emailLock', data: { userId: user.id } },
      { ...ids.user(user.id), type: 'user', data: user },
      'An account with this email already exists',
    );
  }

  async getUserById(id: string): Promise<User | null> {
    return this.read<User>(ids.user(id));
  }

  async getUserByEmail(email: string): Promise<User | null> {
    const lock = await this.read<{ userId: string }>(ids.email(email));
    return lock ? this.getUserById(lock.userId) : null;
  }

  // ---------- polls ----------

  async createPoll(poll: Poll): Promise<void> {
    await this.createWithLock(
      { ...ids.code(poll.code), type: 'codeLock', data: { pollId: poll.id } },
      { ...ids.poll(poll.id), type: 'poll', data: poll },
      'Poll code already in use',
    );
  }

  async getPollById(id: string): Promise<Poll | null> {
    return this.read<Poll>(ids.poll(id));
  }

  async getPollByCode(code: string): Promise<Poll | null> {
    const lock = await this.read<{ pollId: string }>(ids.code(code));
    return lock ? this.getPollById(lock.pollId) : null;
  }

  async listPollsByOwner(ownerId: string): Promise<Poll[]> {
    // Cross-partition query (polls live in their own partitions). Cheap at
    // this scale; sorted here, oldest first, like the DynamoDB index.
    const { resources } = await this.container.items
      .query<Doc<Poll>>({
        query: 'SELECT * FROM c WHERE c.type = "poll" AND c.data.ownerId = @owner',
        parameters: [{ name: '@owner', value: ownerId }],
      })
      .fetchAll();
    return resources
      .map((d) => d.data)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  async updatePoll(poll: Poll, expectedVersion: number): Promise<void> {
    const conflict = () => new AppError('CONFLICT', 'Poll was changed by someone else; reload and try again');
    const key = ids.poll(poll.id);
    const { resource, etag } = await this.container.item(key.id, key.pk).read<Doc<Poll>>();
    if (!resource || resource.data.version !== expectedVersion) throw conflict();
    try {
      // Optimistic locking: replace only if the document is unchanged since we read it (same ETag).
      const doc: Doc<Poll> = { ...key, type: 'poll', data: poll };
      await this.container.item(key.id, key.pk).replace(doc, { accessCondition: { type: 'IfMatch', condition: etag! } });
    } catch (err) {
      if (statusOf(err) === 412) throw conflict();
      throw err;
    }
  }

  // ---------- votes ----------

  async putVote(vote: Vote): Promise<void> {
    const doc: Doc<Vote> = { ...ids.vote(vote.pollId, vote.studentId), type: 'vote', data: vote };
    await this.container.items.upsert(doc); // one vote per student: insert or overwrite
  }

  async getVote(pollId: string, studentId: string): Promise<Vote | null> {
    return this.read<Vote>(ids.vote(pollId, studentId));
  }

  async listVotes(pollId: string): Promise<Vote[]> {
    const { resources } = await this.container.items
      .query<Doc<Vote>>(
        { query: 'SELECT * FROM c WHERE c.type = "vote"' },
        { partitionKey: `poll:${pollId}` }, // single-partition query
      )
      .fetchAll();
    return resources.map((d) => d.data);
  }

  // ---------- cross-cloud sync ----------

  async applySync(change: SyncChange): Promise<SyncOutcome> {
    // Retry if another writer changed the same document between our read and write.
    for (let attempt = 0; attempt < 5; attempt++) {
      const outcome = await this.tryApplySync(change);
      if (outcome !== 'retry') return outcome;
    }
    throw new Error(`applySync: ${change.type} kept changing during sync`);
  }

  private async tryApplySync(change: SyncChange): Promise<SyncOutcome | 'retry'> {
    const { doc, lock } = syncDocs(change);
    const { resource, etag } = await this.container.item(doc.id, doc.pk).read<Doc<Poll | User | Vote>>();

    if (resource) {
      if (!isNewer(change.record, resource.data)) return 'stale';
      try {
        await this.container.item(doc.id, doc.pk).replace(doc, { accessCondition: { type: 'IfMatch', condition: etag! } });
        return 'applied';
      } catch (err) {
        if (statusOf(err) === 412) return 'retry';
        throw err;
      }
    }

    if (lock) {
      try {
        await this.container.items.create(lock.doc);
      } catch (err) {
        if (statusOf(err) !== 409) throw err;
        // The email/code is taken: fine only if it already points to this record
        // (e.g. an earlier attempt wrote the lock and then failed).
        const owner = await this.read<Record<string, string>>(lock.doc);
        if (owner?.[lock.field] !== lock.ownerId) return 'conflict';
      }
    }
    try {
      await this.container.items.create(doc);
      return 'applied';
    } catch (err) {
      if (statusOf(err) === 409) return 'retry';
      throw err;
    }
  }

  // ---------- helpers ----------

  private async read<T>(key: { pk: string; id: string }): Promise<T | null> {
    const { resource } = await this.container.item(key.id, key.pk).read<Doc<T>>();
    return resource ? resource.data : null;
  }

  /** Create a lock document, then the record; undo the lock if the record cannot be written. */
  private async createWithLock(lock: Doc<unknown>, record: Doc<unknown>, conflictMessage: string): Promise<void> {
    try {
      await this.container.items.create(lock);
    } catch (err) {
      if (statusOf(err) === 409) throw new AppError('CONFLICT', conflictMessage);
      throw err;
    }
    try {
      await this.container.items.create(record);
    } catch (err) {
      await this.container.item(lock.id, lock.pk).delete().catch(() => {});
      if (statusOf(err) === 409) throw new AppError('CONFLICT', conflictMessage);
      throw err;
    }
  }
}

function syncDocs(change: SyncChange): {
  doc: Doc<unknown>;
  lock?: { doc: Doc<unknown>; field: string; ownerId: string };
} {
  switch (change.type) {
    case 'user': {
      const user = change.record;
      return {
        doc: { ...ids.user(user.id), type: 'user', data: user },
        lock: { doc: { ...ids.email(user.email), type: 'emailLock', data: { userId: user.id } }, field: 'userId', ownerId: user.id },
      };
    }
    case 'poll': {
      const poll = change.record;
      return {
        doc: { ...ids.poll(poll.id), type: 'poll', data: poll },
        lock: { doc: { ...ids.code(poll.code), type: 'codeLock', data: { pollId: poll.id } }, field: 'pollId', ownerId: poll.id },
      };
    }
    case 'vote': {
      const vote = change.record;
      return { doc: { ...ids.vote(vote.pollId, vote.studentId), type: 'vote', data: vote } };
    }
  }
}

/**
 * Turn a change-feed document into a sync change. Lock documents return null:
 * the other cloud rebuilds its own locks from the user/poll records.
 */
export function syncChangeFromDocument(doc: { type?: unknown; data?: unknown }): SyncChange | null {
  switch (doc.type) {
    case 'user':
      return { type: 'user', record: doc.data as User };
    case 'poll':
      return { type: 'poll', record: doc.data as Poll };
    case 'vote':
      return { type: 'vote', record: doc.data as Vote };
    default:
      return null;
  }
}

export function createCosmosClient(options: Pick<CosmosRepositoryOptions, 'endpoint' | 'key'>): CosmosClient {
  const config: CosmosClientOptions = { endpoint: options.endpoint };
  if (options.key) {
    config.key = options.key;
    // The emulator advertises its own address; use the one we were given.
    config.connectionPolicy = { enableEndpointDiscovery: false };
  } else {
    // In Azure: the Function App's managed identity (no keys or passwords).
    config.aadCredentials = new DefaultAzureCredential();
  }
  return new CosmosClient(config);
}

/**
 * Create the database and container if missing. For the local emulator only;
 * in Azure, Terraform creates them (the app's identity cannot).
 */
export async function ensureContainer(options: CosmosRepositoryOptions, attempts = 30): Promise<void> {
  const client = createCosmosClient(options);
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        const { database } = await client.databases.createIfNotExists({ id: options.databaseId });
        await database.containers.createIfNotExists({ id: options.containerId, partitionKey: partitionKeyDefinition });
        return;
      } catch (err) {
        if (attempt >= attempts) throw err;
        await new Promise((resolve) => setTimeout(resolve, 2000)); // emulator still starting
      }
    }
  } finally {
    client.dispose();
  }
}

function statusOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const { code, statusCode } = err as { code?: unknown; statusCode?: unknown };
  if (typeof statusCode === 'number') return statusCode;
  return typeof code === 'number' ? code : undefined;
}
