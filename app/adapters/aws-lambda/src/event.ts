/**
 * Converts between API Gateway (HTTP API, payload format 2.0) and the shared
 * HttpRequest/HttpResponse used by @cloudduel/core.
 *
 * Payload format 2.0 is what an HTTP API sends to Lambda: method in
 * requestContext.http.method, path in rawPath, header names in lower case,
 * and the body possibly base64-encoded.
 */
import type { HttpRequest, HttpResponse } from '@cloudduel/core';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

export function toHttpRequest(event: APIGatewayProxyEventV2): HttpRequest {
  let body = event.body ?? null;
  if (body !== null && event.isBase64Encoded) {
    body = Buffer.from(body, 'base64').toString('utf8');
  }
  return {
    method: event.requestContext.http.method,
    path: event.rawPath,
    headers: { ...event.headers },
    body,
  };
}

export function toLambdaResult(res: HttpResponse): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode: res.status,
    headers: res.headers,
    body: res.body,
    isBase64Encoded: false,
  };
}
