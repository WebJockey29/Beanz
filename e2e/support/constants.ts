/**
 * Shared by playwright.config.ts and the specs (kept free of @playwright/test and app imports so
 * the config can load it).
 */
export const PORTS = { api: 8787, web: 5174, preview: 4174, legacy: 5173, prod: 4175, apiToken: 8789 } as const;
export const url = (port: number) => `http://localhost:${port}`;

/**
 * Test-only access token for the `prod` project (AUTH_MODE=token, ≥ 32 chars). Not a secret: it
 * only guards the throwaway in-memory test servers.
 */
export const E2E_ACCESS_TOKEN = 'e2e-access-token-0123456789abcdef0123456789abcdef';
