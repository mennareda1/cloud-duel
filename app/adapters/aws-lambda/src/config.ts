/**
 * Lambda settings, read from environment variables that Terraform sets.
 *
 * In AWS the JWT secret is NOT an environment variable (those are visible in
 * the Lambda console). Terraform sets only the *name* of an SSM SecureString
 * parameter, and the function reads the value at startup.
 * JWT_SECRET is accepted only for local tests.
 */
export interface LambdaConfig {
  tableName: string;
  region: string;
  /** SSM parameter holding the JWT secret (used in AWS). */
  jwtSecretParameter: string | undefined;
  /** Secret value directly (local tests only). */
  jwtSecret: string | undefined;
  /** DynamoDB Local URL (local tests only). */
  dynamoEndpoint: string | undefined;
}

export function loadLambdaConfig(env: NodeJS.ProcessEnv): LambdaConfig {
  const tableName = env.DYNAMODB_TABLE;
  if (!tableName) throw new Error('DYNAMODB_TABLE must be set');
  const jwtSecretParameter = env.JWT_SECRET_PARAMETER || undefined;
  const jwtSecret = env.JWT_SECRET || undefined;
  if (!jwtSecretParameter && !jwtSecret) {
    throw new Error('Set JWT_SECRET_PARAMETER (in AWS) or JWT_SECRET (local tests only)');
  }
  return {
    tableName,
    region: env.AWS_REGION ?? 'us-east-1',
    jwtSecretParameter,
    jwtSecret,
    dynamoEndpoint: env.DYNAMODB_ENDPOINT || undefined,
  };
}
