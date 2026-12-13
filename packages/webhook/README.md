# @mcp-events-bridge/webhook

Proposed v0.0.1 API. Optional receiver for [MCP Events](https://github.com/modelcontextprotocol/ext-events) webhook deliveries. It can be used independently of the other packages.

```ts
const handle = createWebhookHandler({
  secret,
  onEvent: async event => {
    await persist(event)
  },
})

app.post('/webhook', c => handle(c.req.raw))
```

The example assumes one configured subscription and an application-provided durable write. The handler takes a Web Request and returns a Response. Hono is only used to illustrate mounting.

## Receiver contract

- Verify the signature and timestamp before processing the payload.
- Handle verification challenges separately and surface gap and termination notices as control events.
- Await the event callback before acknowledging a delivery. A failed write must not return success.
- Expect redelivery. The application owns idempotency and recovery after notification failures.

Subscription provisioning and renewal are outside this example. GitHub and Stripe webhooks require their own verification logic.

Replace this receiver when the official SDK can meet the required acknowledgment and persistence guarantees without changing core or tools.
