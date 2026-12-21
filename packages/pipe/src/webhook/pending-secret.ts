import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import type { PendingSecrets } from './secret-store'

export class WebhookBindError extends Error {
  readonly subscriptionId: string

  constructor(subscriptionId: string, cause: unknown) {
    super('Webhook granted but the verification key could not be stored', { cause })
    this.name = 'WebhookBindError'
    this.subscriptionId = subscriptionId
  }
}

// Owns the key's lifecycle: pending before the request, bound to the granted ID
// after it, and discarded when either step fails.
export async function withPendingSecret<T extends { id: string }>(
  secrets: PendingSecrets,
  request: (secret: string) => Promise<T>,
): Promise<T> {
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)
  let grant: T | undefined
  try {
    grant = await request(secret)
    await secrets.bind(grant.id, secret)
    return grant
  } catch (error) {
    const failure = grant ? new WebhookBindError(grant.id, error) : error
    try {
      await secrets.discard(secret)
    } catch (cleanupError) {
      throw new AggregateError([failure, cleanupError], 'Webhook setup and secret cleanup failed')
    }
    throw failure
  }
}
