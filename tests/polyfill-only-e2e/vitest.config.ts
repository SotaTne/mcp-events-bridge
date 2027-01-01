import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Some scenes take seconds on a slow or busy machine.
    testTimeout: 30_000,
  },
})
