import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
  type WebhookSecrets,
} from '@modelcontextprotocol/client/ext/events'
import type {
  WebhookSender,
  WebhookSendRequest,
  WebhookSendOutcome,
} from '@modelcontextprotocol/server/ext/events'

export type VerifiedDelivery = Exclude<
  VerifiedWebhookRequest,
  { kind: 'verification' | 'rejected' }
>
export type WebhookHandler = (request: Request) => Promise<Response>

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

export function createWebhookSender(
  url: string,
  receive: WebhookHandler,
  fallback?: WebhookSender,
): WebhookSender {
  return async (request: WebhookSendRequest): Promise<WebhookSendOutcome> => {
    if (request.url !== url) return fallback ? fallback(request) : { error: 'connection_refused' }
    const { headers, body, signal } = request
    const response = await receive(new Request(url, { method: 'POST', headers, body, signal }))
    return { status: response.status, body: await response.text() }
  }
}
