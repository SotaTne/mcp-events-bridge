import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
  type WebhookSecrets,
} from '@modelcontextprotocol/client/ext/events'

export type VerifiedDelivery = Exclude<
  VerifiedWebhookRequest,
  { kind: 'verification' | 'rejected' }
>
export type WebhookHandler = (request: Request) => Promise<Response>

/** Verifies an inbound webhook request and passes events, gaps and terminations on. */
export function createWebhookHandler(
  secrets: WebhookSecrets,
  accept: (delivery: VerifiedDelivery) => void | Promise<void>,
): WebhookHandler {
  return async (request: Request): Promise<Response> => {
    const result = await verifyWebhookRequest(request, secrets)
    // The SDK builds both answers, so the application never sees them.
    // A challenge that verified: 200 with the challenge echoed back.
    if (result.kind === 'verification') return result.response
    // Refused: 400, 401, 405, 413, or 503 for an ID the store does not know yet.
    if (result.kind === 'rejected') return result.response
    // Acknowledge only once the application has taken the delivery. If accept throws,
    // the error propagates and the server retries the POST.
    await accept(result)
    return new Response(null, { status: 204 })
  }
}
