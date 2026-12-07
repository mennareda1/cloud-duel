import { createApp } from '@cloudduel/core';
import { DynamoRepository, ensureTable } from '@cloudduel/storage-dynamodb';
import { loadConfig } from './config.js';
import { createExpressApp } from './express-app.js';

const config = loadConfig(process.env);
const dbOptions = {
  tableName: config.tableName,
  region: config.region,
  ...(config.dynamoEndpoint && { endpoint: config.dynamoEndpoint }),
};

// Locally, create the table automatically. In the cloud, Terraform creates it.
if (config.dynamoEndpoint) {
  const result = await ensureTable(dbOptions);
  console.log(`DynamoDB table "${config.tableName}" ${result} at ${config.dynamoEndpoint}`);
}

const app = createApp({ repo: DynamoRepository.create(dbOptions), provider: config.provider, jwtSecret: config.jwtSecret });
const server = createExpressApp(app).listen(config.port, () => {
  console.log(`CloudDuel API (${config.provider}) listening on port ${config.port}`);
});

// Docker sends SIGTERM on "docker compose stop"; finish open requests, then exit.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
  });
}
