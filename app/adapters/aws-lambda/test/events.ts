import type { APIGatewayProxyEventV2 } from 'aws-lambda';

/** Builds a minimal API Gateway HTTP API (payload 2.0) event, like AWS sends. */
export function apiEvent(
  method: string,
  path: string,
  options: { body?: unknown; token?: string; base64?: boolean } = {},
): APIGatewayProxyEventV2 {
  const headers: Record<string, string> = { host: 'example.execute-api.eu-north-1.amazonaws.com' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.body);
    if (options.base64) body = Buffer.from(body, 'utf8').toString('base64');
  }
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers,
    requestContext: {
      accountId: '000000000000',
      apiId: 'example',
      domainName: 'example.execute-api.eu-north-1.amazonaws.com',
      domainPrefix: 'example',
      http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
      requestId: 'test-request',
      routeKey: '$default',
      stage: '$default',
      time: '07/Dec/2026:12:00:00 +0000',
      timeEpoch: 0,
    },
    isBase64Encoded: options.base64 ?? false,
    ...(body !== undefined && { body }),
  };
}
