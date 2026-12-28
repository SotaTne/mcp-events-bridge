import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

// Every test runs on both, as something that works on Node may not exist on Workers.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'node' } },
      {
        plugins: [
          cloudflareTest({
            miniflare: { compatibilityDate: '2026-07-01', compatibilityFlags: ['nodejs_compat'] },
          }),
        ],
        test: { name: 'workers' },
      },
    ],
  },
})
