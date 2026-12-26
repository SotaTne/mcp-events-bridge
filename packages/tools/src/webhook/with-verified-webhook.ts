import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
  type WebhookSecrets,
} from '@modelcontextprotocol/client/ext/events'

/** What a webhook that passed verification carried: an event, a gap or a termination. */
export type VerifiedWebhook = Exclude<VerifiedWebhookRequest, { response: Response }>

/**
 * Verifies a webhook request, passes what it carried to `receive`, then answers 204.
 *
 * `receive` gets the verified content, not the request, and returns no response. It is
 * not called for a challenge or a refused request, which the SDK answers. If it throws,
 * the error propagates and the server retries the POST, so skip a `webhookId` already
 * processed.
 *
 * @example
 * ```ts
 * router.attach(':owner.pipe.invalid', (request, { params }) =>
 *   withVerifiedWebhook(request, secrets.forRequest(request), async (verified) => {
 *     if (verified.kind === 'event') await save(params.owner, verified.event)
 *     // Otherwise 'gap' (events may be missing) or 'terminated' (the server ended it).
 *   }),
 * )
 * ```
 */
export async function withVerifiedWebhook(
  request: Request,
  secrets: WebhookSecrets,
  receive: (verified: VerifiedWebhook) => void | Promise<void>,
): Promise<Response> {
  const verification = await verifyWebhookRequest(request, secrets)
  // The SDK has already answered: it echoed a challenge or refused the request.
  if ('response' in verification) return verification.response
  await receive(verification)
  return new Response(null, { status: 204 })
}
