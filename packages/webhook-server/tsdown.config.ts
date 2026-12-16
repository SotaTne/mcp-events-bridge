import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/node.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  publint: { strict: true },
  deps: {
    // The official MCP Events code is bundled from the preview build until 2.6.0 ships it.
    alwaysBundle: [
      /^sdk-server-preview(\/|$)/,
      /^@modelcontextprotocol\/core(\/|$)/,
      '@modelcontextprotocol/server/_shims',
    ],
    neverBundle: ['@modelcontextprotocol/server', 'zod', /^zod\//],
    // The preview build is named @modelcontextprotocol/server, and pulls in its core.
    onlyBundle: [
      'sdk-server-preview',
      '@modelcontextprotocol/server',
      '@modelcontextprotocol/core',
    ],
  },
})
