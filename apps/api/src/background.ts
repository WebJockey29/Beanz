import type { AppDeps } from './app';

/** Runs `task` after the response when the runtime supports it, otherwise before. Never throws. */
export async function afterResponse(deps: AppDeps, task: () => Promise<unknown>) {
  const run = () =>
    task().catch((err: unknown) =>
      console.error('[api] background task failed:', err instanceof Error ? err.message : err),
    );
  if (deps.background) deps.background(run());
  else await run();
}
