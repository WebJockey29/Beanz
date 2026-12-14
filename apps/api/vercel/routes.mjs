// Routing for the Vercel deployment (Build Output API v3 `config.json` routes), plus a tiny
// resolver that applies them the way Vercel does for the rule kinds used here. The resolver backs
// the local preview server (`npm run preview:vercel`) and the routing tests, so the rules that
// ship are the rules that were tested.

/** The one API function (functions/api.func). */
export const API_FUNCTION = '/api';

export const routes = [
  // Build-hashed files never change: cache them for a year.
  { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
  // The service worker and the app shell must always be revalidated, so updates reach phones.
  { src: '^/(sw\\.js|workbox-[^/]*\\.js|index\\.html|manifest\\.webmanifest)$', headers: { 'cache-control': 'public, max-age=0, must-revalidate' }, continue: true },
  // Every /api request goes to the function, before static files are even looked at, so a
  // static file can never shadow the API. The function sees the original path (/api/machines…).
  { src: '^/api(?:/.*)?$', dest: API_FUNCTION },
  { handle: 'filesystem' },
  // SPA fallback: deep links such as /beans/123 serve the app shell (never for /api).
  { src: '^/(?!api(?:/|$)).*$', dest: '/index.html' },
];

/**
 * Resolves a path against `routes`: returns { kind: 'function' | 'static' | 'notfound', path, headers }.
 * `hasStatic(path)` answers whether the static output contains that file.
 * Supports what `routes` uses: src/dest, headers + continue, and the filesystem phase.
 */
export function resolveRoute(pathname, hasStatic, rules = routes) {
  const headers = {};
  for (const rule of rules) {
    if (rule.handle === 'filesystem') {
      if (pathname !== '/' && hasStatic(pathname)) return { kind: 'static', path: pathname, headers };
      if (pathname === '/' && hasStatic('/index.html')) return { kind: 'static', path: '/index.html', headers };
      continue;
    }
    if (!new RegExp(rule.src).test(pathname)) continue;
    if (rule.headers) Object.assign(headers, rule.headers);
    if (rule.dest) {
      if (rule.dest === API_FUNCTION) return { kind: 'function', path: pathname, headers };
      return hasStatic(rule.dest) ? { kind: 'static', path: rule.dest, headers } : { kind: 'notfound', path: pathname, headers };
    }
    if (!rule.continue) break;
  }
  return { kind: 'notfound', path: pathname, headers };
}
