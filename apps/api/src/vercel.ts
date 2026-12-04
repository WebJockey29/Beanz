// Vercel Function entry (Node.js runtime) for the one Vercel project that also serves the web app:
// every /api/* request lands here (same origin, so no CORS and no VITE_API_URL in production).
// Bundled by `apps/api/build-vercel.mjs` into Vercel's Build Output API layout (docs/HOSTING.md).
//
// The default export is a classic Node `(req, res)` listener (@hono/node-server's
// getRequestListener), the most widely supported Vercel Node.js function signature. Behind it is
// the same per-request model as the Workers entry (worker.ts), which it reuses: one Postgres
// connection per request (Supabase transaction pooler, port 6543), closed once the response and
// the learnedParams refresh are done. On Vercel that refresh runs after the response through
// `waitUntil` from @vercel/functions; anywhere else (tests, a plain Node host) it is awaited
// before the response is returned, because there `waitUntil` would silently do nothing.
import { getRequestListener } from '@hono/node-server';
import { waitUntil } from '@vercel/functions';
import { connectPostgres, createWorker, type Connect, type WaitUntilContext, type WorkerEnv } from './worker';

export interface VercelHandlerOptions {
  connect?: Connect;
  /** Defaults to process.env (the Vercel project's environment variables). */
  env?: WorkerEnv;
  /** Defaults to @vercel/functions' waitUntil inside a Vercel invocation, else awaiting the work. */
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** True inside a Vercel invocation: the runtime publishes a request context with waitUntil. */
function platformWaitUntilAvailable(): boolean {
  const store = (globalThis as Record<symbol, { get?: () => { waitUntil?: unknown } | undefined } | undefined>)[
    Symbol.for('@vercel/request-context')
  ];
  return typeof store?.get?.()?.waitUntil === 'function';
}

/** Web-standard handler (Request → Response). */
export function createVercelHandler(opts: VercelHandlerOptions = {}) {
  const worker = createWorker(opts.connect ?? connectPostgres);
  const env = opts.env ?? (process.env as WorkerEnv);

  return async function handler(request: Request): Promise<Response> {
    if (opts.waitUntil || platformWaitUntilAvailable()) {
      const wait = opts.waitUntil ?? ((p: Promise<unknown>) => void waitUntil(p));
      return worker.fetch(request, env, { waitUntil: wait });
    }
    // No platform waitUntil: finish the background work (and the close) before responding.
    const pending: Promise<unknown>[] = [];
    const ctx: WaitUntilContext = { waitUntil: (p) => void pending.push(p) };
    const res = await worker.fetch(request, env, ctx);
    await Promise.allSettled(pending);
    return res;
  };
}

/** Node `(req, res)` listener around a web handler; global Request/Response stay untouched. */
export const toNodeListener = (handler: (request: Request) => Promise<Response>) =>
  getRequestListener(handler, { overrideGlobalObjects: false });

export default toNodeListener(createVercelHandler());
