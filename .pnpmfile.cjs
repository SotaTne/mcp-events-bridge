// MCP Events is merged into the TypeScript SDK but not released on npm yet, so the
// webhook packages bundle its preview build from pkg.pr.new. That build depends on the
// matching preview of @modelcontextprotocol/core by URL, which blockExoticSubdeps refuses.
//
// Rather than turning blockExoticSubdeps off, this points that one dependency at the core
// preview that the root package.json depends on directly (pinned by integrity in the
// lockfile). Remove this file and the root `sdk-core-preview` devDependency once
// @modelcontextprotocol/server 2.6.0 ships MCP Events on npm.

const path = require('node:path')

const PREVIEW = 'https://pkg.pr.new/'
const CORE_PREVIEW = path.join(__dirname, 'node_modules', 'sdk-core-preview')

module.exports = {
  hooks: {
    readPackage(pkg) {
      const core = pkg.dependencies?.['@modelcontextprotocol/core']
      if (pkg.name.startsWith('@modelcontextprotocol/') && core?.startsWith(PREVIEW)) {
        pkg.dependencies['@modelcontextprotocol/core'] = `link:${CORE_PREVIEW}`
      }
      return pkg
    },
  },
}
