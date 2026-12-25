# Pipe on Durable Objects

Run `pnpm --filter pipe-workers-tests test` from the repository root after installing dependencies. The Cloudflare Vitest plugin runs this test-only Worker in local workerd with a SQLite-backed Durable Object. No account or deployment is required.

[Consumer](app/worker.ts) consumes Pipe events in the same Durable Object. Its start RPC returns after subscription setup. The caller never needs to read an HTTP stream. Storage records the last sequence per test user as a stand-in for publishing. The test uses one subscription per user. Real callers must derive the user from verified credentials and authorize every management operation.

```mermaid
flowchart TB
  Caller["Test caller"] -->|start or stop RPC| Consumer
  subgraph DO["One shared Durable Object"]
    Consumer["Consumer fixture"] -->|push| A["Pipe for user A"]
    Consumer -->|push| B["Pipe for user B"]
    A <-->|fetch and stream A| MCP["Shared test MCP handler"]
    B <-->|fetch and stream B| MCP
    A -->|iterator A| Consumer
    B -->|iterator B| Consumer
    Consumer -->|last sequence per user| Store[(DO storage)]
  end
  Caller -->|emit RPC via fixture| MCP
```

[The test server](app/mcp.ts) runs locally to make event injection deterministic. Replace the fetch callback to route requests to the deployment's MCP endpoint. [StreamForwarder](app/stream-forwarder.ts) separately tests optional HTTP forwarding and cancellation. It is not part of the Consumer path.

`waitUntil` does not guarantee an always-on consumer. See [DO lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/). Plan for reauthorization and resubscription or use webhook delivery for offline consumers.

The eviction case closes the stream first because evictDurableObject waits for in-flight work to drain. The crash case intentionally calls ctx.abort('test reset') with a live subscription. workerd may print this expected exception. Both cases check that the last stored value survives and that the app can open a fresh subscription. Replay is off. These tests do not establish uninterrupted delivery during eviction or indefinite background execution.

- [Testing with Durable Objects](https://developers.cloudflare.com/durable-objects/examples/testing-with-durable-objects/)
- [Streams API](https://developers.cloudflare.com/workers/runtime-apis/streams/)
