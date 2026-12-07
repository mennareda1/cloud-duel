import { HttpRequest } from '@azure/functions';

/** Builds an Azure Functions HTTP request, like the Functions host passes to our handler. */
export function fnRequest(method: string, path: string, options: { body?: unknown; token?: string } = {}): HttpRequest {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return new HttpRequest({
    method,
    url: `https://cloudduel-test.azurewebsites.net${path}`,
    headers,
    ...(options.body !== undefined && { body: { string: JSON.stringify(options.body) } }),
  });
}
