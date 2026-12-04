// Local stand-in for Vercel: serves .vercel/output (after `npm run build:vercel`) on one origin,
// with the same routes (vercel/routes.mjs) and the bundled API function's Node (req, res) export.
// The function reads its env from this process, e.g.
//   DATABASE_URL=postgres://… APP_ACCESS_TOKEN=… AUTH_MODE=token PORT=3000 npm run preview:vercel -w @beanz/api
// Not a full Vercel emulator: no waitUntil context (the refresh is awaited before responding),
// no region, no limits. It proves the bundle, the launcher contract and the routing.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveRoute } from '../vercel/routes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.env.VERCEL_OUTPUT_DIR ?? join(here, '../../../.vercel/output'));
const staticDir = join(outDir, 'static');
const fnFile = join(outDir, 'functions/api.func/index.mjs');
if (!existsSync(fnFile)) {
  console.error(`No Vercel build at ${outDir}. Run \`npm run build:vercel\` from the repo root first.`);
  process.exit(1);
}
const listener = (await import(pathToFileURL(fnFile).href)).default;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.woff2': 'font/woff2', '.map': 'application/json',
};
const hasStatic = (p) => {
  const file = join(staticDir, p);
  return file.startsWith(staticDir) && existsSync(file) && statSync(file).isFile();
};

const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  const route = resolveRoute(pathname, hasStatic);
  for (const [k, v] of Object.entries(route.headers)) res.setHeader(k, v);
  if (route.kind === 'function') return void listener(req, res);
  if (route.kind === 'static') {
    res.setHeader('content-type', TYPES[extname(route.path)] ?? 'application/octet-stream');
    return void createReadStream(join(staticDir, route.path)).pipe(res);
  }
  res.statusCode = 404;
  res.end('Not found');
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`[vercel-preview] http://localhost:${port} (output: ${outDir})`));
