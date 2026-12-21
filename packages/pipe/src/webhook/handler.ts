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
    if (result.kind === 'rejected' || result.kind === 'verification') return result.response
    await accept(result)
    return new Response(null, { status: 204 })
  }
}
