# Security guidance

## Before sending a reference

Verify the incoming webhook against the original bytes using the sender's signature scheme. Map external event names to trusted labels. Use a configured tool name and a fresh, unpredictable retrieval ID; if overriding `generateId`, return an application-controlled, unpredictable ID rather than an unverified upstream webhook ID. Never interpolate issue titles, upstream IDs or payload fields into a notification.

The events bridge derives its IDs from the event, its `data` included, so that the same event keeps its ID. They are no secret: whoever sees a notification and knows the rest can check a guess at the `data`. Reading takes more than the ID, as the bridge only reads the caller's own events.

The connector's `destinationOf` may read the `_meta` of a tool call, which anyone can write. It only picks among the caller's own subscriptions, so it cannot reach another user's. Look up where to send by the principal, and let the destination choose only among what belongs to them. It goes into the callback URL, so put no secret in it.

## At retrieval

Authenticate the caller and restrict reads to the authorized tenant and recipient. Use the same scope on write and read. In a shared service, bind the store to a verified scope per request or enforce access in the storage layer. A random ID and a tool name are insufficient proof of access.

Treat notifications as forgeable. Allow only expected tools on trusted servers. Treat returned content as external data even when the webhook signature was valid. Require separate authorization for actions suggested by that content.

## Storage and failure

Keep secrets and raw payloads out of logs. The webhook master secret can forge every webhook, so follow the rules in [webhook signing secrets](../packages/pipe/README.md#webhook-signing-secrets). Set retention in the store. Memory storage loses data on restart. Test that another tenant cannot retrieve the event, and for custom webhook handlers ensure a failed durable write cannot produce a successful webhook acknowledgment.

For internal Events calls, forward only verified authInfo. Derive the same tenant and subject on both handlers from authInfo alone. Check authorization in event definitions and on subsequent reads. Application middleware on the public HTTP route does not run on internal requests. The app must handle revocation before token expiry.
