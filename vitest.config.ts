import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@mcp-events-bridge/core': path.resolve(rootDir, 'packages/core/src/index.ts'),
      '@mcp-events-bridge/tools': path.resolve(rootDir, 'packages/tools/src/index.ts'),
      '@mcp-events-bridge/webhook': path.resolve(rootDir, 'packages/webhook/src/index.ts'),
      'mcp-events-bridge': path.resolve(rootDir, 'packages/mcp-events-bridge/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'tests/**/*.test.ts'],
  },
})
