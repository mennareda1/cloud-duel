/**
 * Azure Functions entry point (Node.js v4 programming model).
 * Registers ONE HTTP function that receives every /api/... request; routing
 * then happens in the shared core, exactly as on AWS.
 *
 * host.json sets routePrefix to "", so the URL is /api/..., not /api/api/...
 */
import { app } from '@azure/functions';
import { handler } from './handler.js';

app.http('api', {
  route: 'api/{*path}',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
  authLevel: 'anonymous', // our own JWT login protects the endpoints
  handler,
});

export { handler };
