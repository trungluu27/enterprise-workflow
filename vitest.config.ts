import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['{packages,services,apps}/**/*.test.ts'], exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/.next/**'] } },
      {
        test: {
          name: 'int',
          include: ['{packages,services}/**/*.int.test.ts'],
          exclude: ['**/node_modules/**'],
          setupFiles: ['./scripts/test-env.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
