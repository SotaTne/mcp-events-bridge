import type { WebhookSender } from '@modelcontextprotocol/server/ext/events'

const TIMEOUT_MS = 10_000

/**
 * Sends a webhook to an agent that supports MCP Events. Workers can only reach public addresses.
 * Elsewhere, use a sender that refuses private ones, such as `nodeWebhookSender` of the SDK.
 */
export const sendWebhook: WebhookSender = async ({ url, headers, body, signal }) => {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.any([signal, timeout]),
    })
    return { status: response.status, body: await response.text() }
  } catch {
    return { error: timeout.aborted ? 'timeout' : 'connection_refused' }
  }
}
