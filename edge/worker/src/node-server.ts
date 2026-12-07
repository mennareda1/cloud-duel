/**
 * Runs the edge router locally as a plain Node.js HTTP server (in Docker).
 * In Phase 5 the same EdgeRouter runs inside a Cloudflare Worker instead.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { configFromEnv } from './config.js';
import { EdgeRouter } from './router.js';

const config = configFromEnv(process.env);
const router = new EdgeRouter(config, { fetch: globalThis.fetch, now: Date.now, random: Math.random });
const port = Number(process.env.PORT ?? 3000);
const healthIntervalMs = Number(process.env.EDGE_HEALTH_INTERVAL_MS ?? 5000);

async function toRequest(req: IncomingMessage): Promise<Request> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v !== undefined) headers.set(k, v);
  }
  const method = req.method ?? 'GET';
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.url ?? '/'}`, {
    method,
    headers,
    ...(method !== 'GET' && method !== 'HEAD' && { body: Buffer.concat(chunks) }),
  });
}

async function send(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (key !== 'content-encoding' && key !== 'content-length') headers[key] = value;
  });
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}

const server = createServer((req, res) => {
  const started = Date.now();
  toRequest(req)
    .then((request) => router.handle(request))
    .then(async (response) => {
      await send(res, response);
      if (req.url !== '/edge/status') {
        console.log(`${req.method} ${req.url} -> ${response.headers.get('x-served-by') ?? '-'} ${response.status} ${Date.now() - started}ms`);
      }
    })
    .catch((err) => {
      console.error('edge error', err);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":{"code":"EDGE_ERROR","message":"Edge router error"}}');
    });
});

server.listen(port, () => {
  console.log(`Edge router (${config.mode}) on port ${port} -> ${config.providers.map((p) => `${p.name}=${p.baseUrl}`).join(', ')}`);
});

void router.runHealthChecks();
const timer = setInterval(() => void router.runHealthChecks(), healthIntervalMs);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    clearInterval(timer);
    server.close(() => process.exit(0));
  });
}
