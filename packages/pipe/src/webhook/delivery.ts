import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
  type WebhookSecrets,
} from '@modelcontextprotocol/client/ext/events'
import type { WebhookSender } from '@modelcontextprotocol/server/ext/events'

export type VerifiedDelivery = Exclude<
  VerifiedWebhookRequest,
  { kind: 'verification' | 'rejected' }
>
type Handler = (request: Request) => Promise<Response>

export function createWebhookHandler(
  secrets: WebhookSecrets,
  accept: (delivery: VerifiedDelivery) => void | Promise<void>,
): Handler {
  return async (request) => {
    const result = await verifyWebhookRequest(request, secrets)
    if (result.kind === 'rejected' || result.kind === 'verification') return result.response
    await accept(result)
    return new Response(null, { status: 204 })
  }
}

export function createWebhookSender(
  url: string,
  receive: Handler,
  fallback?: WebhookSender,
): WebhookSender {
  return async (request) => {
    if (request.url !== url) return fallback ? fallback(request) : { error: 'connection_refused' }
    const { headers, body, signal } = request
    const response = await receive(new Request(url, { method: 'POST', headers, body, signal }))
    return { status: response.status, body: await response.text() }
  }
}
