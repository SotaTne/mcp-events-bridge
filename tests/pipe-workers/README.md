# Pipe on Durable Objects

Run `pnpm --filter pipe-workers-tests test` from the repository root after installing dependencies. The Cloudflare Vitest plugin runs this test-only Worker in local workerd with a SQLite-backed Durable Object. No account or deployment is required.

Each Feed owns both the EventsExtension and its Pipe. A push iterator can receive events from later RPC calls to that live object. The HTTP case exposes one byte per event through a ReadableStream and checks that cancelling the reader releases the SDK subscription.

The eviction case closes the stream first because evictDurableObject waits for in-flight work to drain. The crash case intentionally calls ctx.abort('test reset') with a live subscription. workerd may print this expected exception. Both cases check that the last stored value survives and that the app can open a fresh subscription. Replay is off. These tests do not establish uninterrupted delivery during eviction or indefinite background execution.

- [Testing with Durable Objects](https://developers.cloudflare.com/durable-objects/examples/testing-with-durable-objects/)
- [Streams API](https://developers.cloudflare.com/workers/runtime-apis/streams/)
