/**
 * Integration test: runs the shared Repository contract against a real
 * DynamoDB Local container. Start it first with:  npm run db:up
 */
import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { runRepositoryContract } from '@cloudduel/core/testing';
import { afterAll, beforeAll } from 'vitest';
import { DynamoRepository, tableDefinition } from '../src/index.js';

const endpoint = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
const tableName = `cloudduel-test-${randomUUID()}`;
const client = new DynamoDBClient({
  endpoint,
  region: 'local',
  credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
});

beforeAll(async () => {
  try {
    await client.send(new CreateTableCommand(tableDefinition(tableName)));
  } catch (err) {
    throw new Error(
      `Cannot reach DynamoDB Local at ${endpoint}. Is it running? Start it with "npm run db:up". (${String(err)})`,
    );
  }
  await waitUntilTableExists({ client, maxWaitTime: 30 }, { TableName: tableName });
}, 40_000);

afterAll(async () => {
  await client.send(new DeleteTableCommand({ TableName: tableName })).catch(() => undefined);
  client.destroy();
});

runRepositoryContract('DynamoDB Local', () => new DynamoRepository(DynamoDBDocumentClient.from(client), tableName));
