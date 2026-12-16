import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  publint: { strict: true },
  treeshake: {
    moduleSideEffects: [{ test: /^pkce-challenge$/, external: true, sideEffects: false }],
  },
  deps: {
    // The official MCP Events code is bundled from the preview build until 2.6.0 ships it.
    alwaysBundle: [
      /^sdk-client-preview(\/|$)/,
      /^@modelcontextprotocol\/core(\/|$)/,
      '@modelcontextprotocol/client/_shims',
    ],
    // The preview's shared chunk imports pkce-challenge for OAuth, which the events code does not
    // use: it is left out of the bundle, and its import is dropped as having no side effects.
    neverBundle: ['@modelcontextprotocol/client', 'zod', /^zod\//, 'pkce-challenge'],
    // Checked by package name: the preview builds are named @modelcontextprotocol/client and /core.
    onlyBundle: ['@modelcontextprotocol/client', '@modelcontextprotocol/core'],
  },
})
