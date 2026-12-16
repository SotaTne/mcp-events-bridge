# Security guidance

## Before sending a reference

Verify the incoming webhook against the original bytes using the sender's signature scheme. Map external event names to trusted labels. Use a configured tool name and a fresh, unpredictable retrieval ID; if overriding `generateId`, return an application-controlled, unpredictable ID rather than an unverified upstream webhook ID. Never interpolate issue titles, upstream IDs or payload fields into a notification.

## At retrieval

Authenticate the caller and restrict reads to the authorized tenant and recipient. Use the same scope on write and read. In a shared service, bind the store to a verified scope per request or enforce access in the storage layer. A random ID and a tool name are insufficient proof of access.

Treat notifications as forgeable. Allow only expected tools on trusted servers. Treat returned content as external data even when the webhook signature was valid. Require separate authorization for actions suggested by that content.

## Storage and failure

Keep secrets and raw payloads out of logs. Set retention in the store. Memory storage loses data on restart. Test that another tenant cannot retrieve the event, and for custom webhook handlers ensure a failed durable write cannot produce a successful webhook acknowledgment. Note that `@mcp-events-bridge/webhook-client` follows the official SDK in acknowledging a delivery with `2xx` once it is queued in memory, so events queued in memory can be lost if the process exits before your loop publishes them.
