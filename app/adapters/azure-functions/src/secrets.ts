import { DefaultAzureCredential } from '@azure/identity';
import { SecretClient } from '@azure/keyvault-secrets';

/**
 * Reads one secret from Key Vault using the Function App's managed identity.
 * The identity has the "Key Vault Secrets User" role on this one secret only.
 * (DefaultAzureCredential picks the user-assigned identity named by the
 * AZURE_CLIENT_ID app setting.)
 */
export async function loadSecretFromKeyVault(vaultUri: string, name: string): Promise<string> {
  const client = new SecretClient(vaultUri, new DefaultAzureCredential());
  const secret = await client.getSecret(name);
  if (!secret.value) throw new Error(`Key Vault secret ${name} is empty`);
  return secret.value;
}
