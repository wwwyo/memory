import { defineConfig } from 'vitest/config';

// Tests run in Node: the memory is a temporary folder and the CLI is spawned over stdio.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
