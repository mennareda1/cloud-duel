import { handleHttp, type App } from '@cloudduel/core';
import express, { type ErrorRequestHandler, type Express } from 'express';

/**
 * Thin adapter: turn an Express request into the core HttpRequest format and
 * send back the core HttpResponse. All API logic lives in @cloudduel/core.
 */
export function createExpressApp(app: App): Express {
  const server = express();
  server.disable('x-powered-by'); // do not advertise the framework

  // Read every body as raw text (max 100 KB); the core parses the JSON.
  server.use(express.text({ type: () => true, limit: '100kb' }));

  // One log line per request: method, path, status, duration.
  server.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      console.log(`${req.method} ${req.path} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });
    next();
  });

  server.use(async (req, res, next) => {
    try {
      const result = await handleHttp(app, {
        method: req.method,
        path: req.path,
        headers: req.headers,
        body: typeof req.body === 'string' ? req.body : null,
      });
      res.status(result.status).set(result.headers).send(result.body);
    } catch (err) {
      next(err);
    }
  });

  // Errors raised by Express itself, e.g. a body larger than 100 KB.
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === 'number' && err.status < 500 ? err.status : 500;
    if (status === 500) console.error('Express error', err);
    res
      .status(status)
      .type('application/json')
      .send(JSON.stringify({ error: { code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: 'Invalid request' } }));
  };
  server.use(onError);

  return server;
}
