# Contributing

With [mise](https://mise.jdx.dev), `mise install` gets you the right Node.js and pnpm.

Run `pnpm install`, then `pnpm build`, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` from the repository root. Each root command runs the matching script in every package. Tests and type checks read workspace packages from source, so they do not need a build first.

Read the [design principles](docs/principles.md), [terms](docs/terms.md) and [how we test](docs/testing.md), [architecture](docs/architecture.md) and [security guidance](docs/security.md). Describe the use case and how an application can remove the change later. Keep package-specific API details in that package's README.

Update the English and Japanese root READMEs together, including roadmap changes. Keep examples aligned across languages. The documents in `docs` that also exist as `-ja` change together too, in the same PR. There the Japanese version is the original, and decides where the two differ. `pnpm lint` checks relative links, and the [design principles](docs/principles.md) that a rule can check. It also fails on variables, exports, files and dependencies that nothing uses. It cannot see an unused method.

## Tests

Read [how we test](docs/testing.md) before adding, moving or deleting a test. It says where a test belongs, and what to do where the polyfill differs from a client that supports MCP Events.

Build output and published files include only what `src/index.ts` reaches, so tests are never published.
