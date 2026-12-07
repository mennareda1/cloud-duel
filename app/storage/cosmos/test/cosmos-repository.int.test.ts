/**
 * Integration test: runs the shared Repository contract against the Cosmos DB
 * emulator in Docker. Start it first with:  npm run cosmos:up
 * (the emulator takes up to a minute to start the first time).
 */
import { randomUUID } from 'node:crypto';
import { runRepositoryContract } from '@cloudduel/core/testing';
import { afterAll, beforeAll } from 'vitest';
import { CosmosRepository, createCosmosClient, ensureContainer, type CosmosRepositoryOptions } from '../src/index.js';

// The emulator's well-known key, published in Microsoft's documentation. Not a secret.
const EMULATOR_KEY = 'C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==';

const options: CosmosRepositoryOptions = {
  endpoint: process.env.COSMOS_ENDPOINT ?? 'http://localhost:8081',
  key: EMULATOR_KEY,
  databaseId: 'cloudduel-test',
  containerId: `items-${randomUUID()}`,
};

beforeAll(async () => {
  try {
    await ensureContainer(options, 5);
  } catch (err) {
    throw new Error(
      `Cannot reach the Cosmos DB emulator at ${options.endpoint}. Start it with "npm run cosmos:up". (${String(err)})`,
    );
  }
}, 60_000);

afterAll(async () => {
  const client = createCosmosClient(options);
  await client.database(options.databaseId).container(options.containerId).delete().catch(() => {});
  client.dispose();
});

runRepositoryContract('CosmosRepository', () => CosmosRepository.create(options));
