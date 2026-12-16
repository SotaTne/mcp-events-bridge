import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  publint: { strict: true },
  deps: {
    neverBundle: [/^@mcp-events-bridge\//, /^@modelcontextprotocol\//],
  },
})
