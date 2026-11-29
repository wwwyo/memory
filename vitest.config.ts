import { defineConfig } from 'vitest/config';

// Tests run in Node: the store is exercised against node:sqlite, which speaks the same SQL
// as a Durable Object's SQLite storage. Nothing here imports `cloudflare:workers`.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
