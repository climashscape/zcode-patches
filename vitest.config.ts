import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Tests compile payloads on demand instead of reading the publish-time bundle.
      '#payloads': fileURLToPath(new URL('./test/helpers/payloads-registry.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts', 'patches/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
