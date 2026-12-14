// Assembles the Vercel deployment in Build Output API v3 form (https://vercel.com/docs/build-output-api):
//   .vercel/output/config.json                routes (API first, static files, SPA fallback)
//   .vercel/output/static/                    the web app build (apps/web/dist)
//   .vercel/output/functions/api.func/        the API as one Node.js function (esbuild bundle)
// Vercel uses this folder as-is when the build command creates it (vercel.json → buildCommand
// `npm run build:vercel`). We bundle ourselves because Vercel's zero-config `api/` builder emits
// the workspace's extensionless ESM imports unbundled, which Node can't load (verified with
// `vercel build`: ERR_MODULE_NOT_FOUND).
//
// Usage: node apps/api/build-vercel.mjs  (after `npm run build -w @beanz/web`; the root script
// `npm run build:vercel` does both). Options via env:
//   VERCEL_FUNCTION_REGION  region id next to the Supabase database (default fra1 = Frankfurt)
//   VERCEL_FUNCTION_MAX_DURATION  seconds (default 90: a label scan can take ~65 s worst case)
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { routes } from './vercel/routes.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

/**
 * `@vercel/functions`' entry re-exports everything (OIDC, cache, purge, websockets), which drags
 * jose, ws and execa into the bundle even though we only call `waitUntil`. Its CommonJS barrel
 * can't be tree-shaken, so resolve the import straight to the package's own `wait-until.js`.
 */
const vercelFunctionsWaitUntil = {
  name: 'vercel-functions-wait-until',
  setup(b) {
    const pkgDir = dirname(createRequire(join(here, 'package.json')).resolve('@vercel/functions'));
    b.onResolve({ filter: /^@vercel\/functions$/ }, () => ({ path: join(pkgDir, 'wait-until.js') }));
  },
};

export const NODE_RUNTIME = 'nodejs22.x';

/**
 * @param {{ outDir?: string, webDist?: string | null, region?: string, maxDuration?: number, quiet?: boolean, sourcemap?: boolean }} [opts]
 * webDist: null skips the static part (tests of the function alone).
 */
export async function buildVercelOutput(opts = {}) {
  const outDir = opts.outDir ?? join(repoRoot, '.vercel/output');
  const webDist = opts.webDist === undefined ? join(repoRoot, 'apps/web/dist') : opts.webDist;
  const region = opts.region ?? process.env.VERCEL_FUNCTION_REGION ?? 'fra1';
  const maxDuration = opts.maxDuration ?? Number(process.env.VERCEL_FUNCTION_MAX_DURATION ?? 90);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  if (webDist !== null) {
    if (!existsSync(join(webDist, 'index.html')))
      throw new Error(`No web build at ${webDist}: run \`npm run build -w @beanz/web\` first (or \`npm run build:vercel\`).`);
    cpSync(webDist, join(outDir, 'static'), { recursive: true });
  }

  const fnDir = join(outDir, 'functions/api.func');
  mkdirSync(fnDir, { recursive: true });
  await build({
    entryPoints: [join(here, 'src/vercel.ts')],
    outfile: join(fnDir, 'index.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    sourcemap: opts.sourcemap ?? true,
    minify: false,
    // PGlite is dev/test only and never reached from this entry; keep it out if anything imports it.
    external: ['@electric-sql/pglite'],
    // CommonJS dependencies inside an ESM bundle need a real `require`.
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    plugins: [vercelFunctionsWaitUntil],
    logLevel: opts.quiet ? 'warning' : 'info',
  });
  writeFileSync(
    join(fnDir, '.vc-config.json'),
    JSON.stringify(
      {
        runtime: NODE_RUNTIME,
        handler: 'index.mjs',
        launcherType: 'Nodejs',
        // Leave the body stream untouched: Hono reads it (multipart scan uploads, JSON).
        shouldAddHelpers: false,
        shouldAddSourcemapSupport: opts.sourcemap ?? true,
        supportsResponseStreaming: true,
        maxDuration,
        regions: [region],
      },
      null,
      2,
    ),
  );

  writeFileSync(join(outDir, 'config.json'), JSON.stringify({ version: 3, routes }, null, 2));
  return { outDir, region, maxDuration };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outDir, region } = await buildVercelOutput();
  console.log(`Vercel output ready in ${outDir} (function region ${region}, runtime ${NODE_RUNTIME})`);
}
