// Bundles the Node server into dist/server.js (workspace TS such as
// @beanz/shared is inlined). PGlite and postgres stay external (native/wasm assets).
import { build } from 'esbuild';

await build({
  entryPoints: { server: 'src/server.ts', migrate: 'src/db/migrate.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: ['@electric-sql/pglite', 'postgres'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
