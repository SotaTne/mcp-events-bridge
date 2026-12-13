# Architecture

The app chooses a delivery path per recipient. For example, it can keep sending the existing webhook to one agent and send a reference to another. Removing the latter path requires removing its publish call and tool registration. Other recipients keep their existing subscriptions.

## Package boundaries

The planned pnpm workspace has four packages.

- **core** owns storage, reference creation and formatting. Keep SDK and framework types out of its public API.
- **tools** uses core and the official MCP server SDK to register a read-only fetch tool.
- **mcp-events-bridge** composes core and tools. It has no dependency on the webhook receiver.
- **webhook** handles MCP Events webhook subscriptions (registration and TTL renewal) and accepts standard HTTP requests, calling application code with verified events. It can be replaced independently.

## One event, two requests

1. The app verifies an incoming event and selects a trusted name. For internal events the app can call the bridge directly.
2. The bridge assigns a retrieval ID, awaits the store write and returns an EventRef. A failed write produces no reference.
3. The app decides how to notify the recipient. A failed notification does not roll back the write. The app owns retries.
4. A later MCP tool call resolves the ID in the caller's authorized scope. If the MCP server is created per request, register the tool on each instance and share the underlying store across requests.

A reference carries the retrieval tool because an out-of-band message loses MCP connection context. Formatting is separate so structured channels need no text field. The tool name locates a reader and cannot authenticate the sender.

## Limits

Two store operations support lookup by known ID. They do not provide unread discovery, atomic deduplication or guaranteed delivery. An agent without a notification channel needs an external inbox. The core bridge does not select clients or manage subscriptions; temporary MCP Events webhook subscription registration and TTL renewal live only in the optional webhook package.

Evaluate the [SDK Events proposal](https://github.com/modelcontextprotocol/typescript-sdk/pull/3209) against the [webhook contract](../packages/webhook/README.md) before replacing the webhook package. Check when it acknowledges a request, how it manages subscription state, and what survives a restart.
