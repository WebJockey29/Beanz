import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: the app's Vite (pinned) and Vitest's bundled Vite differ, and
// component tests don't need the PWA plugin. JSX uses the automatic runtime from tsconfig.
export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    css: false,
  },
});
