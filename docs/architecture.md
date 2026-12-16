# Architecture

The app chooses a delivery path per recipient. For example, it can keep sending the existing webhook to one agent and send a reference to another. Removing the latter path requires removing its publish call and tool registration. Other recipients keep their existing subscriptions.

## Package boundaries

The pnpm workspace publishes four packages. There is no combined package: an app that serves the fetch tool installs core and tools, and an app that only publishes events installs core. The two webhook packages are optional and independent of core and tools.

- **core** owns storage, reference creation and formatting. Keep SDK and framework types out of its public API.
- **tools** uses core and the official MCP server SDK to register a read-only fetch tool.
- **webhook-client** and **webhook-server** carry the official MCP Events implementation ([SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209), commit `abf757e`) to SDK 2.5 until 2.6 releases it. Each bundles the SDK's preview build and wraps it only where 2.5 lacks what the official code needs; it has no webhook code of its own. Their peer dependency is `@modelcontextprotocol/client` or `@modelcontextprotocol/server` `~2.5.0`. They add no custom APIs, so users migrate with a single import change. The preview build depends on its `@modelcontextprotocol/core` by URL, which pnpm's `blockExoticSubdeps` refuses; `.pnpmfile.cjs` points that one dependency at the private workspace package `packages/sdk-core-preview` instead. Remove both, with the two packages' preview devDependencies, when 2.6 ships.

## One event, two requests

1. The app verifies an incoming event and selects a trusted name. For internal events the app can call the bridge directly.
2. The bridge assigns a retrieval ID, awaits the store write and returns an EventRef. A failed write produces no reference.
3. The app decides how to notify the recipient. A failed notification does not roll back the write. The app owns retries.
4. A later MCP tool call resolves the ID in the caller's authorized scope. If the MCP server is created per request, register the tool on each instance and share the underlying store across requests.

A reference carries the retrieval tool because an out-of-band message loses MCP connection context. Formatting is separate so structured channels need no text field. The tool name locates a reader and cannot authenticate the sender.

## Limits

Two store operations support lookup by known ID. They do not provide unread discovery, atomic deduplication or guaranteed delivery. An agent without a notification channel needs an external inbox. The core bridge does not select clients or manage subscriptions.

The webhook packages behave as the official SDK does: webhook-client acknowledges a delivery with `2xx` once it is queued in memory, without persisting it first. Neither uses push delivery, which SDK 2.5 cannot carry; subscriptions use webhook or poll. Both will be deprecated once SDK 2.6 ships MCP Events (see each package's README for the import change).
