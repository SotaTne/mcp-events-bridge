import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Most of a scene is waiting, and the slowest wait for a subscription to be renewed.
    maxConcurrency: 30,
    testTimeout: 40_000,
    // Saves the results for `pnpm requirements:check`.
    reporters: ['default', 'blob'],
  },
})
