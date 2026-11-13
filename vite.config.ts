/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  server: {
    // IPv4 loopback: reachable as both localhost and 127.0.0.1 (the default
    // bound only ::1 on Windows, so 127.0.0.1:5173 refused connections).
    host: process.env.VITE_HOST || '127.0.0.1',
    // Windows' native watcher drops rapid back-to-back writes and atomic
    // replaces (temp file + rename), leaving Vite serving stale modules.
    // Polling costs a little CPU but never misses a change.
    // data/ (databases, downloads, models, captures: some 9,000 files, none of
    // them client source) and the build output are never watched, so polling
    // stays on the source tree and a database write, a capture or a scratch
    // build never costs a poll or reloads an open page.
    watch: process.platform === 'win32'
      ? { usePolling: true, interval: 300, ignored: ['**/data/**', '**/dist/**'] }
      : { ignored: ['**/data/**', '**/dist/**'] },
    proxy: {
      '/api': {
        // API_PORT lets parallel checkouts run their own API server.
        // 127.0.0.1, not localhost: Windows may resolve localhost to ::1 while the
        // API listens on IPv4 loopback only.
        target: `http://127.0.0.1:${process.env.API_PORT || 3001}`,
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts', 'shared/**/*.test.ts'],
    // Component tests opt into jsdom with a `// @vitest-environment jsdom` docblock.
    setupFiles: ['./vitest.setup.ts'],
    // Page render tests (jsdom + large fixtures) can exceed 5 s on a busy machine.
    testTimeout: 30_000,
    // No test may open a database file. Some modules touch the database at import time (the
    // routers mark interrupted runs), and without this a test run opened data/gold.db, applied
    // whatever migration files existed in the tree — a draft included — and wrote to it.
    // ':memory:' gives every worker its own throwaway database (server/db/client.ts).
    // No test may bill a paid integration either: server/lib/env.ts loads .env (dotenv), which holds
    // the user's real OpenRouter and Databento keys, and dotenv never overrides a variable that is
    // already set — so an empty value here keeps both out of every test process. A test that needs a
    // key sets a dummy one and injects its fetch.
    env: { DB_PATH: ':memory:', OPENROUTER_API_KEY: '', DATABENTO_API_KEY: '' },
  },
})
