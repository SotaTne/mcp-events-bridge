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

/**
 * Verifies an inbound webhook request and passes events, gaps and terminations to
 * processDelivery. Answers 204 once it resolves. If it throws, the server retries the POST,
 * so skip a webhookId already processed.
 */
export function createWebhookHandler(
  secrets: WebhookSecrets,
  processDelivery: (delivery: VerifiedDelivery) => void | Promise<void>,
): WebhookHandler {
  return async (request: Request): Promise<Response> => {
    const verifyResult = await verifyWebhookRequest(request, secrets)
    // The SDK builds both answers, so the application never sees them.
    // A challenge that verified: 200 with the challenge echoed back.
    if (verifyResult.kind === 'verification') return verifyResult.response
    // Refused: 400, 401, 405, 413, or 503 for an ID the store does not know yet.
    if (verifyResult.kind === 'rejected') return verifyResult.response
    // Acknowledge only once the application has processed the delivery. If processing
    // throws, the error propagates and the server retries the POST.
    await processDelivery(verifyResult)
    return new Response(null, { status: 204 })
  }
}
