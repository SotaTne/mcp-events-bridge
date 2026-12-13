# @mcp-events-bridge/webhook

Proposed v0.0.1 API. Optional [MCP Events (SEP-3415)](https://github.com/modelcontextprotocol/ext-events) webhook client and receiver. Covers subscription registration, TTL renewal and verified webhook delivery handling until official SDK support is ready. It can be used independently of the other packages.

```ts
import { createWebhookHandler } from '@mcp-events-bridge/webhook'

const handle = createWebhookHandler({
  secret,
  onEvent: async event => {
    await persist(event)
  },
})

app.post('/webhook', c => handle(c.req.raw))
```

The example assumes one configured subscription and an application-provided durable write. The handler takes a Web Request and returns a Response. Hono is only used to illustrate mounting.

## Webhook contract

- Register (`events/subscribe`), renew before `refreshBefore`, and unsubscribe (`events/unsubscribe`) webhook subscriptions.
- Verify the signature and timestamp before processing the payload.
- Handle verification challenges separately and surface `gap` and `terminated` notices as control events.
- Await the event callback before acknowledging a delivery. A failed write must not return success.
- Expect redelivery. The application owns idempotency and recovery after notification failures.

The subscription registration, TTL renewal and multi-subscription secret resolution APIs are being finalized for v0.0.1. GitHub and Stripe webhooks require their own verification logic.

Replace this package when the official SDK can meet the required subscription, acknowledgment and persistence guarantees without changing core or tools.
