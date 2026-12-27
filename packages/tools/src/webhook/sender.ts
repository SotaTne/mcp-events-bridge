import type {
  WebhookSender,
  WebhookSendOutcome,
  WebhookSendRequest,
} from '@modelcontextprotocol/server/ext/events'
import type { WebhookRouter } from './router'

export interface WebhookSenderOptions {
  router: WebhookRouter
  /** Sends the POSTs no attached receiver takes. Without it they fail as connection_refused. */
  passthrough?: WebhookSender | undefined
}

/**
 * A webhookSender for EventsExtension. POSTs for a host attached to the router reach its
 * receiver in process, with the original URL and what the pattern captured. A receiver that
 * throws counts as a refused connection, so the server retries.
 */
export function createWebhookSender({ router, passthrough }: WebhookSenderOptions): WebhookSender {
  return async (request: WebhookSendRequest): Promise<WebhookSendOutcome> => {
    const match = router.route(request.url)
    if (!match) return passthrough ? passthrough(request) : { error: 'connection_refused' }
    const { url, headers, body, signal } = request
    const post = new Request(url, { method: 'POST', headers, body, signal })
    const response = await match.receiver(post, { params: match.params })
    return { status: response.status, body: await response.text() }
  }
}
