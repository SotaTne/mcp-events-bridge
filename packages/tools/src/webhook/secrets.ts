import type { WebhookSecrets } from '@modelcontextprotocol/client/ext/events'

const encoder = new TextEncoder()

/** Signing secrets computed from the callback URL, so none is stored. */
export interface DerivedWebhookSecrets {
  /** The secret to subscribe this URL with. The same URL always gives the same one. */
  forUrl(url: string): Promise<string>
  /** What verifies a webhook sent to the request's URL. */
  forRequest(request: Request): WebhookSecrets
}

/**
 * Derives each webhook's signing secret from one master secret and the callback URL.
 *
 * Whoever knows the master secret can forge every webhook, so make it random and keep it
 * like a password. Changing it invalidates active subscriptions until they are renewed.
 * Use a URL per subscription to give each its own secret.
 *
 * @example
 * ```ts
 * const secrets = deriveWebhookSecrets(masterSecret)
 * await pipe.subscribeWebhook(params, { url, secret: await secrets.forUrl(url) })
 * // Where the webhook arrives:
 * withVerifiedWebhook(request, secrets.forRequest(request), receive)
 * ```
 *
 * @throws {RangeError} when the master secret is shorter than 32 characters.
 */
export function deriveWebhookSecrets(masterSecret: string): DerivedWebhookSecrets {
  if (typeof masterSecret !== 'string' || masterSecret.length < 32) {
    throw new RangeError('masterSecret must be at least 32 characters')
  }

  async function forUrl(url: string): Promise<string> {
    const algorithm = { name: 'HMAC', hash: 'SHA-256' }
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(masterSecret),
      algorithm,
      false,
      ['sign'],
    )
    // Normalized as Request.url is, so both sides derive from the same text.
    const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(new URL(url).href))
    return `whsec_${btoa(String.fromCharCode(...new Uint8Array(mac)))}`
  }

  return {
    forUrl,
    forRequest({ url }) {
      // The URL decides the secret, not the ID. The SDK tries it for a challenge too, so a
      // subscription still waiting for its ID needs no pending secret.
      return { forSubscription: async () => [await forUrl(url)], pending: () => [] }
    },
  }
}
