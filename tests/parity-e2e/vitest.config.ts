import { defineConfig } from 'vitest/config'
import { RequirementsReporter } from './official/reporter'

export default defineConfig({
  test: {
    // Most of a scene is waiting, and the slowest wait for a subscription to be renewed.
    maxConcurrency: 30,
    testTimeout: 15_000,
    reporters: ['default', new RequirementsReporter()],
  },
})
