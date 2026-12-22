# Webhook signing secrets

An MCP server signs every webhook with a secret that the subscriber chose, so the receiver can tell it from a forgery. This project **stores no such secret**. It computes one from a master secret and the callback URL each time it needs it.

```
secret = "whsec_" + base64(HMAC-SHA256(master secret, callback URL))
```

```mermaid
sequenceDiagram
  participant P as Subscriber (Pipe)
  participant S as EventsExtension
  participant R as Receiver
  Note over P: compute the secret from the URL
  P->>S: events/subscribe (URL, secret)
  S->>R: signed challenge to the URL
  Note over R: compute the same secret from the URL
  R-->>S: challenge response
  S-->>P: grant
  S->>R: signed event to the URL
  Note over R: compute it again and verify
```

[`createWebhookSecrets`](../packages/tools/src/webhook/secrets.ts) does this on both sides.

```ts
const secrets = createWebhookSecrets(masterSecret)

await pipe.webhook(params, { url, secret: await secrets.forUrl(url) })
// Where the webhook arrives:
withVerifiedWebhook(request, secrets.forRequest(request), handle)
```

Only the way the secret is made differs from the SDK's `generateWebhookSecret`. The `whsec_` format, the signatures, the challenge and the SDK's verification are unchanged.

## Why not generate and store them

The usual way is a random secret per subscription, stored where the receiver can read it. We did that first and dropped it, because the store caused the problems:

| With a store | Computed |
| --- | --- |
| The server sends its challenge **before the subscribe returns**, so the receiver must see the secret at once. On an eventually consistent store such as Workers KV it may not, and the subscribe fails with `401`. | Nothing to wait for |
| A secret is first pending, then moved to its subscription ID, which needs transactions. | One value throughout |
| If the response to a renewal is lost, the server has the new secret and the receiver does not. Deliveries fail once the grace period ends. | A renewal keeps the secret |
| Secrets of ended subscriptions pile up unless something deletes them. | Nothing to delete |

A store pays off when the subscriber and the receiver belong to different parties. Here they are the same application, usually the same process, so they can share one master secret instead.

## What this costs

- **The master secret opens every subscription.** Whoever has it can forge any webhook. A leaked random secret would affect one subscription. An attacker still has to reach the receiver: an inbox host such as `*.pipe.invalid` is reachable only from inside the process, a public callback URL from anywhere.
- **It departs from a recommendation.** The Events specification recommends that client SDKs generate secrets from a random source. It requires `whsec_` and 24 to 64 bytes, which these secrets meet.
- **Secrets do not rotate on renewal.** To replace them, change the master secret. Active subscriptions then fail verification until they are renewed.
- **An ended subscription's secret stays valid for its URL.** The server stops sending and no store holds the secret, but a delivery it signed would still verify.

## Rules

1. Generate the master secret randomly, for example with `openssl rand -base64 32`. Keep it in a secret manager such as `wrangler secret`, never in the repository. `createWebhookSecrets` refuses fewer than 32 characters, but cannot tell whether they are random.
2. Use one URL per subscription, for example a hash of the owner in the host and of the event name and arguments in the path. Subscriptions sharing a URL share a secret.
3. Receive on the exact URL you subscribed with. Behind a proxy that rewrites the host or path, `request.url` differs and verification fails.

The server's own `webhookStore` still holds each subscription's secret, since it signs with it. Protect that store like credentials. The SDK deletes the record when the subscription ends.

To receive webhooks in an application that must not know the master secret, generate and store a secret per subscription instead. The [SDK guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/docs/clients/events.md) shows how, and `pipe.webhook` and `withVerifiedWebhook` accept those too.
