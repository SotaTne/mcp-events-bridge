# Architecture

The app chooses a delivery path per recipient. For example, it can keep sending the existing webhook to one agent and send a reference to another. Removing the latter path requires removing its publish call and tool registration. Other recipients keep their existing subscriptions.

## Package boundaries

The pnpm workspace publishes three packages. There is no combined package: an app that serves the fetch tool installs core and tools, and an app that only publishes events installs core.

- **core** owns storage, reference creation and formatting. Keep SDK and framework types out of its public API.
- **tools** uses core and the official MCP server SDK to register a read-only fetch tool.
- **webhook** is a temporary webhook-mode polyfill matching [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) (`0652cc374d782b694fe0bbde886c26e871112a7a`) with `@modelcontextprotocol/client` as a peer dependency and no dependency on other bridge packages. It intentionally adds no custom APIs so users migrate with a single import change.

## One event, two requests

1. The app verifies an incoming event and selects a trusted name. For internal events the app can call the bridge directly.
2. The bridge assigns a retrieval ID, awaits the store write and returns an EventRef. A failed write produces no reference.
3. The app decides how to notify the recipient. A failed notification does not roll back the write. The app owns retries.
4. A later MCP tool call resolves the ID in the caller's authorized scope. If the MCP server is created per request, register the tool on each instance and share the underlying store across requests.

A reference carries the retrieval tool because an out-of-band message loses MCP connection context. Formatting is separate so structured channels need no text field. The tool name locates a reader and cannot authenticate the sender.

## Limits

Two store operations support lookup by known ID. They do not provide unread discovery, atomic deduplication or guaranteed delivery. An agent without a notification channel needs an external inbox. The core bridge does not select clients or manage subscriptions.

The optional `@mcp-events-bridge/webhook` package mirrors [SDK PR #3209](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209)'s webhook-mode behavior (acknowledging `2xx` once queued in memory, without guaranteeing persistence before ack), omits `poll` and `push`, and will be deprecated once the official SDK ships and verifies drop-in `import` compatibility against the [webhook package README](../packages/webhook/README.md).
