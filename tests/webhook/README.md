# Webhook tests

These tests follow a webhook from subscription to receipt: Pipe subscribes, the SDK server signs and sends, and [@mcp-events-polyfill/tools](../../packages/tools/README.md#webhook-router) receives and verifies. Everything runs in one process. Run them with `pnpm --filter webhook-tests test`.

| Question | Where to look |
| --- | --- |
| Do subscribing, renewing and cancelling work per user? | [subscription](tests/subscription.test.ts) |
| Is an altered delivery refused? | [delivery](tests/delivery.test.ts) |
| How often does the server verify a callback URL? | [verification](tests/verification.test.ts) |
| Can one user take over another's webhook? | [takeover](tests/takeover.test.ts) |

Tests of Pipe alone are in [tests/pipe](../pipe/README.md).
