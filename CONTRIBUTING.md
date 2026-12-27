# Contributing

Run `pnpm install`, then `pnpm build`, `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm format:check` from the repository root. Each root command runs the matching script in every package. Tests and type checks read workspace packages from source, so they do not need a build first.

Read the [design principles](docs/principles.md) and [terms](docs/terms.md) (in Japanese), [architecture](docs/architecture.md) and [security guidance](docs/security.md). Describe the use case and how an application can remove the change later. Keep package-specific API details in that package's README.

Update the English and Japanese root READMEs together, including roadmap changes. Keep examples aligned across languages. `pnpm lint` checks relative links, and the [design principles](docs/principles.md) that a rule can check.

## Tests

Place a test by what it exercises:

- **One module**: put `name.test.ts` next to `src/name.ts` and import that module directly, whether or not the package exports it. Move and delete them together.
- **What only shows once things are connected**, such as an event reaching a subscriber through a real server: put it in `tests/`, and use the packages the way an application does.

Prefer the first. Build output and published files include only what `src/index.ts` reaches, so tests are never published.
