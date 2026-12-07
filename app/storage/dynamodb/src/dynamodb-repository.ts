import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
  type DynamoDBClientConfig,
} from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { AppError, type Poll, type Repository, type User, type Vote } from '@cloudduel/core';
import { GSI1, keys, tableDefinition } from './table.js';

export interface DynamoRepositoryOptions {
  tableName: string;
  /** Set only for DynamoDB Local, e.g. http://localhost:8000. */
  endpoint?: string;
  region?: string;
}

/** Key attributes added for DynamoDB; removed before records are returned. */
type StoredItem = Record<string, unknown>;

export class DynamoRepository implements Repository {
  private readonly db: DynamoDBDocumentClient;
  private readonly table: string;

  constructor(db: DynamoDBDocumentClient, tableName: string) {
    this.db = db;
    this.table = tableName;
  }

  /** Create a repository from settings (AWS credentials come from the environment). */
  static create(options: DynamoRepositoryOptions): DynamoRepository {
    return new DynamoRepository(createDocumentClient(options), options.tableName);
  }

  /** Cheapest possible round trip; uses only the GetItem permission the app already has. */
  async ping(): Promise<void> {
    await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: 'HEALTH', sk: 'HEALTH' } }));
  }

  // ---------- users ----------

  async createUser(user: User): Promise<void> {
    // Write the user and an "email lock" together: both succeed or neither does.
    await this.transact(
      [
        { ...keys.user(user.id), entity: 'user', ...user },
        { ...keys.email(user.email), entity: 'emailLock', userId: user.id },
      ],
      'An account with this email already exists',
    );
  }

  async getUserById(id: string): Promise<User | null> {
    return this.get<User>(keys.user(id));
  }

  async getUserByEmail(email: string): Promise<User | null> {
    const lock = await this.get<{ userId: string }>(keys.email(email));
    return lock ? this.getUserById(lock.userId) : null;
  }

  // ---------- polls ----------

  async createPoll(poll: Poll): Promise<void> {
    await this.transact(
      [
        { ...this.pollItem(poll) },
        { ...keys.code(poll.code), entity: 'codeLock', pollId: poll.id },
      ],
      'Poll code already in use',
    );
  }

  async getPollById(id: string): Promise<Poll | null> {
    return this.get<Poll>(keys.poll(id));
  }

  async getPollByCode(code: string): Promise<Poll | null> {
    const lock = await this.get<{ pollId: string }>(keys.code(code));
    return lock ? this.getPollById(lock.pollId) : null;
  }

  async listPollsByOwner(ownerId: string): Promise<Poll[]> {
    return this.queryAll<Poll>({
      TableName: this.table,
      IndexName: GSI1,
      KeyConditionExpression: 'gsi1pk = :owner',
      ExpressionAttributeValues: { ':owner': `OWNER#${ownerId}` },
    });
  }

  async updatePoll(poll: Poll, expectedVersion: number): Promise<void> {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: this.pollItem(poll),
          // Optimistic locking: only replace the record if nobody changed it meanwhile.
          ConditionExpression: 'attribute_exists(pk) AND version = :expected',
          ExpressionAttributeValues: { ':expected': expectedVersion },
        }),
      );
    } catch (err) {
      if (isNamed(err, 'ConditionalCheckFailedException')) {
        throw new AppError('CONFLICT', 'Poll was changed by someone else; reload and try again');
      }
      throw err;
    }
  }

  // ---------- votes ----------

  async putVote(vote: Vote): Promise<void> {
    await this.db.send(
      new PutCommand({
        TableName: this.table,
        Item: { ...keys.vote(vote.pollId, vote.studentId), entity: 'vote', ...vote },
      }),
    );
  }

  async getVote(pollId: string, studentId: string): Promise<Vote | null> {
    return this.get<Vote>(keys.vote(pollId, studentId));
  }

  async listVotes(pollId: string): Promise<Vote[]> {
    return this.queryAll<Vote>({
      TableName: this.table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :vote)',
      ExpressionAttributeValues: { ':pk': `POLL#${pollId}`, ':vote': 'VOTE#' },
      ConsistentRead: true, // include votes written a moment ago
    });
  }

  // ---------- helpers ----------

  private pollItem(poll: Poll): StoredItem {
    return {
      ...keys.poll(poll.id),
      gsi1pk: `OWNER#${poll.ownerId}`,
      gsi1sk: `${poll.createdAt}#${poll.id}`,
      entity: 'poll',
      ...poll,
    };
  }

  private async get<T>(key: { pk: string; sk: string }): Promise<T | null> {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: key, ConsistentRead: true }));
    return res.Item ? stripKeys<T>(res.Item) : null;
  }

  /** Run a query and follow pagination until every item is read. */
  private async queryAll<T>(input: QueryCommandInput): Promise<T[]> {
    const items: T[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await this.db.send(new QueryCommand({ ...input, ExclusiveStartKey: startKey }));
      for (const item of res.Items ?? []) items.push(stripKeys<T>(item));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  }

  /** Insert several new items atomically; CONFLICT if any key already exists. */
  private async transact(items: StoredItem[], conflictMessage: string): Promise<void> {
    try {
      await this.db.send(
        new TransactWriteCommand({
          TransactItems: items.map((Item) => ({
            Put: { TableName: this.table, Item, ConditionExpression: 'attribute_not_exists(pk)' },
          })),
        }),
      );
    } catch (err) {
      if (isNamed(err, 'TransactionCanceledException')) {
        const reasons = (err as { CancellationReasons?: Array<{ Code?: string }> }).CancellationReasons ?? [];
        if (reasons.some((r) => r.Code === 'ConditionalCheckFailed')) {
          throw new AppError('CONFLICT', conflictMessage);
        }
      }
      throw err;
    }
  }
}

export function clientConfig(options: Omit<DynamoRepositoryOptions, 'tableName'>): DynamoDBClientConfig {
  const config: DynamoDBClientConfig = { region: options.region ?? process.env.AWS_REGION ?? 'us-east-1' };
  if (options.endpoint) {
    config.endpoint = options.endpoint;
    // DynamoDB Local accepts any credentials; these dummy values are not secrets.
    config.credentials = { accessKeyId: 'local', secretAccessKey: 'local' };
  }
  return config;
}

export function createDocumentClient(options: DynamoRepositoryOptions): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient(clientConfig(options)), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

/**
 * Create the table if it does not exist. For local development only; in the
 * cloud, Terraform creates the table. Retries while DynamoDB Local starts up.
 */
export async function ensureTable(options: DynamoRepositoryOptions, attempts = 20): Promise<'created' | 'exists'> {
  const client = new DynamoDBClient(clientConfig(options));
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await client.send(new DescribeTableCommand({ TableName: options.tableName }));
        return 'exists';
      } catch (err) {
        if (isNamed(err, 'ResourceNotFoundException')) {
          try {
            await client.send(new CreateTableCommand(tableDefinition(options.tableName)));
          } catch (createErr) {
            // Another server created it at the same moment: fine, just wait for it.
            if (!isNamed(createErr, 'ResourceInUseException')) throw createErr;
          }
          await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: options.tableName });
          return 'created';
        }
        if (attempt >= attempts) throw err;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  } finally {
    client.destroy();
  }
}

function stripKeys<T>(item: Record<string, unknown>): T {
  const { pk: _pk, sk: _sk, gsi1pk: _g1, gsi1sk: _g2, entity: _e, ...record } = item;
  return record as T;
}

function isNamed(err: unknown, name: string): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === name;
}
