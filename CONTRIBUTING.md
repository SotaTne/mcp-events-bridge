# Contributing

Run `pnpm install`, then `pnpm build`, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` from the repository root. Each root command runs the matching script in every package. Tests and type checks read workspace packages from source, so they do not need a build first.

Read the [architecture](docs/architecture.md) and [security guidance](docs/security.md). Describe the use case and how an application can remove the change later. Keep package-specific API details in that package's README. The webhook packages bundle a preview build of the MCP SDK; see [architecture](docs/architecture.md#package-boundaries) before changing `.pnpmfile.cjs` or `packages/sdk-core-preview`.

Update the English and Japanese root READMEs together, including roadmap changes. Check links and keep examples aligned across languages.

## Tests

Place a test by what it exercises:

- **Public API**: put it in the package's `tests/` directory and import only from `../src/index`. These tests describe the package's contract and should survive internal refactoring.
- **One internal module**: put `name.test.ts` next to `src/name.ts` and import that module directly. Delete the test with the module.
- **Several packages together**: put it in `tests/integration`.

Keep each test file to one feature, such as `tests/memory-store.test.ts`, rather than one file per package. Build output and published files include only what `src/index.ts` reaches, so colocated tests are never published.
