// Bundles the Lambda function and everything it imports (our core code, the
// AWS SDK, bcryptjs, jose, zod) into ONE file: dist/lambda/index.mjs.
// Terraform zips that folder and uploads it. One file means no node_modules
// to upload and exactly the package versions we tested.
//
// Run from the repository root:  npm run build -w @cloudduel/aws-lambda
import { build } from 'esbuild';
import { rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outdir = join(root, 'dist', 'lambda');
rmSync(outdir, { recursive: true, force: true });

await build({
  entryPoints: [join(root, 'src', 'index.ts')], // exports handler (API) and replicator (sync)
  outfile: join(outdir, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22', // must match the Lambda runtime in Terraform (nodejs22.x)
  format: 'esm',
  mainFields: ['module', 'main'],
  minify: true,
  keepNames: true, // keeps function names readable in error stack traces
  legalComments: 'none',
  // Some bundled packages still call require(); give ES modules a require function.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'warning',
});

const kb = (statSync(join(outdir, 'index.mjs')).size / 1024).toFixed(0);
console.log(`Lambda bundle: dist/lambda/index.mjs (${kb} KB)`);
