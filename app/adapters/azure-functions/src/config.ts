/**
 * Function App settings, read from app settings (environment variables)
 * that Terraform sets.
 *
 * In Azure the JWT secret is NOT an app setting (those are visible in the
 * portal). Terraform sets only the Key Vault address and the secret's name;
 * the function reads the value at startup with its managed identity, the
 * same approach as the AWS version (SSM Parameter Store).
 * JWT_SECRET and COSMOS_KEY are accepted only for local tests.
 */
export interface FunctionConfig {
  keyVaultUri: string | undefined;
  jwtSecretName: string;
  /** Secret value directly (local tests only). */
  jwtSecret: string | undefined;
  cosmosEndpoint: string;
  cosmosDatabase: string;
  cosmosContainer: string;
  /** Emulator key: local tests only. In Azure, the managed identity is used. */
  cosmosKey: string | undefined;
  /** Key Vault secret name of the cross-cloud sync secret (no sync endpoint if unset). */
  syncSecretName: string | undefined;
  /** Sync secret directly (local tests only). */
  syncSecret: string | undefined;
}

export function loadFunctionConfig(env: NodeJS.ProcessEnv): FunctionConfig {
  const keyVaultUri = env.KEY_VAULT_URI || undefined;
  const jwtSecret = env.JWT_SECRET || undefined;
  if (!keyVaultUri && !jwtSecret) {
    throw new Error('Set KEY_VAULT_URI (in Azure) or JWT_SECRET (local tests only)');
  }
  const cosmosEndpoint = env.COSMOS_ENDPOINT;
  if (!cosmosEndpoint) throw new Error('COSMOS_ENDPOINT must be set');
  return {
    keyVaultUri,
    jwtSecretName: env.JWT_SECRET_NAME ?? 'jwt-secret',
    jwtSecret,
    cosmosEndpoint,
    cosmosDatabase: env.COSMOS_DATABASE ?? 'cloudduel',
    cosmosContainer: env.COSMOS_CONTAINER ?? 'items',
    cosmosKey: env.COSMOS_KEY || undefined,
    syncSecretName: env.SYNC_SECRET_NAME || undefined,
    syncSecret: env.SYNC_SECRET || undefined,
  };
}
