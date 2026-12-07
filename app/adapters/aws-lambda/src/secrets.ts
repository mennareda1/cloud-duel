import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * Reads a SecureString parameter from SSM Parameter Store and decrypts it.
 * The Lambda's IAM role must allow ssm:GetParameter on this one parameter
 * (and kms:Decrypt with the AWS-managed SSM key, which is allowed by default).
 */
export async function loadSecretFromSsm(name: string, region: string): Promise<string> {
  const client = new SSMClient({ region });
  try {
    const out = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const value = out.Parameter?.Value;
    if (!value) throw new Error(`SSM parameter ${name} is empty`);
    return value;
  } finally {
    client.destroy();
  }
}
