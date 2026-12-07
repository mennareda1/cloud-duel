import type { Provider } from '@cloudduel/core';

/** Server settings, read from environment variables (see .env.example). */
export interface ServerConfig {
  port: number;
  provider: Provider;
  jwtSecret: string;
  tableName: string;
  dynamoEndpoint: string | undefined; // set only for DynamoDB Local
  region: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const jwtSecret = env.JWT_SECRET ?? '';
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long. See .env.example.');
  }
  const provider = env.PROVIDER ?? 'local';
  if (provider !== 'local' && provider !== 'aws' && provider !== 'azure') {
    throw new Error(`PROVIDER must be local, aws or azure (got "${provider}")`);
  }
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT is not a valid port: ${env.PORT}`);

  return {
    port,
    provider,
    jwtSecret,
    tableName: env.DYNAMODB_TABLE ?? 'cloudduel',
    dynamoEndpoint: env.DYNAMODB_ENDPOINT || undefined,
    region: env.AWS_REGION ?? 'us-east-1',
  };
}
