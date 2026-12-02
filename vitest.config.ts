import { defineConfig } from 'vitest/config';

// Tests run in Node: the memory is a temporary folder, the CLI is spawned over stdio, and the hosted
// adapter's store runs on node:sqlite, which speaks the same SQL as a Durable Object's SQLite storage.
// Nothing here imports `cloudflare:workers`.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
