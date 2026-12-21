import type {
  WebhookSender,
  WebhookSendOutcome,
  WebhookSendRequest,
} from '@modelcontextprotocol/server/ext/events'
import type { WebhookInbox } from './inbox'

export interface WebhookSenderOptions {
  inbox: WebhookInbox
  /** Sends the POSTs no inbox handler takes. Without it they fail as connection_refused. */
  passthrough?: WebhookSender
}

/**
 * A webhookSender for EventsExtension. POSTs for a host attached to the inbox reach its
 * handler in process, with the original URL. A handler that throws counts as a refused
 * connection, so the server retries.
 */
export function createWebhookSender({ inbox, passthrough }: WebhookSenderOptions): WebhookSender {
  return async (request: WebhookSendRequest): Promise<WebhookSendOutcome> => {
    const handler = inbox.handlerFor(request.url)
    if (!handler) return passthrough ? passthrough(request) : { error: 'connection_refused' }
    const { url, headers, body, signal } = request
    const response = await handler(new Request(url, { method: 'POST', headers, body, signal }))
    return { status: response.status, body: await response.text() }
  }
}
