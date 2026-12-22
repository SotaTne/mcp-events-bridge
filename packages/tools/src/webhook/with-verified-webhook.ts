import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
  type WebhookSecrets,
} from '@modelcontextprotocol/client/ext/events'

/** What a webhook that passed verification carried: an event, a gap or a termination. */
export type VerifiedWebhook = Exclude<VerifiedWebhookRequest, { response: Response }>

/**
 * Verifies a webhook request and hands what it carried to handle, then answers 204.
 * If handle throws, the error propagates and the server retries the POST, so skip a
 * webhookId already processed.
 */
export async function withVerifiedWebhook(
  request: Request,
  secrets: WebhookSecrets,
  handle: (verified: VerifiedWebhook) => void | Promise<void>,
): Promise<Response> {
  const verifyResult = await verifyWebhookRequest(request, secrets)
  // The SDK has already answered: it echoed a challenge or refused the request.
  if ('response' in verifyResult) return verifyResult.response
  await handle(verifyResult)
  return new Response(null, { status: 204 })
}
