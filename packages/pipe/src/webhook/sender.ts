import type {
  WebhookSender,
  WebhookSendRequest,
  WebhookSendOutcome,
} from '@modelcontextprotocol/server/ext/events'
import type { WebhookHandler } from './handler'

/** Hands POSTs for the given URL to a local handler and the rest to the fallback. */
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
