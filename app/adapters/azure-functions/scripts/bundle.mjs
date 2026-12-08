// Builds the deployable Function App folder: dist/function/
//   index.mjs     everything bundled into one file (our code + libraries)
//   host.json     Functions host settings
//   package.json  tells the host where the code is ("main")
// The deploy script zips this folder and uploads it.
//
// Run from the repository root:  npm run build -w @cloudduel/azure-functions
import { build } from 'esbuild';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'dist', 'function');
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'index.ts')],
  outfile: join(outdir, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22', // must match the Function App runtime in Terraform (node 22)
  format: 'esm',
  mainFields: ['module', 'main'],
  // Provided by the Azure Functions host at runtime; it is not an npm package.
  external: ['@azure/functions-core'],
  minify: true,
  keepNames: true,
  legalComments: 'none',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
});

writeFileSync(
  join(outdir, 'host.json'),
  JSON.stringify(
    {
      version: '2.0',
      // Needed for the Cosmos DB trigger (HTTP is built in).
      extensionBundle: { id: 'Microsoft.Azure.Functions.ExtensionBundle', version: '[4.*, 5.0.0)' },
      extensions: { http: { routePrefix: '' } },
      logging: {
        // Sample request telemetry so a load test does not flood Application Insights (cost).
        applicationInsights: { samplingSettings: { isEnabled: true, maxTelemetryItemsPerSecond: 5, excludedTypes: 'Exception' } },
      },
    },
    null,
    2,
  ),
);
writeFileSync(
  join(outdir, 'package.json'),
  JSON.stringify({ name: 'cloudduel-function', version: '0.1.0', type: 'module', main: 'index.mjs' }, null, 2),
);

const kb = (statSync(join(outdir, 'index.mjs')).size / 1024).toFixed(0);
console.log(`Function bundle: dist/function/ (index.mjs ${kb} KB, host.json, package.json)`);
