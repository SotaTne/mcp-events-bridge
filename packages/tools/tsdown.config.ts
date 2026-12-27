import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  publint: { strict: true },
  deps: {
    // Pipe is private, so its code ships inside this package.
    alwaysBundle: ['@mcp-events-polyfill/pipe'],
    neverBundle: ['@mcp-events-polyfill/core', /^@modelcontextprotocol\//],
  },
})
