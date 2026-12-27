import { canonicalJson } from '../subscription-key'
import type { SubscriptionTarget } from '../types'

/** Matches the host of every URL made here. */
export const WEBHOOK_URL_HOSTS = '*.mcp-events-polyfill.invalid'

/** The longest callback URL the server accepts. */
const MAX_URL_LENGTH = 2048

/**
 * The callback URL of a subscription. It says whose and which one it is, so nothing has to
 * remember that. The same subscription always gets the same URL.
 *
 * The server keeps the URL with the subscription. If it came out differently one day, older
 * subscriptions could be neither renewed nor ended, so a new form needs a new version.
 *
 * @throws {Error} when the arguments do not fit in a URL.
 */
export async function webhookUrlOf(
  principal: string,
  { name, arguments: args = {} }: SubscriptionTarget,
): Promise<string> {
  const url = new URL(`https://${await hostLabelOf(principal)}.mcp-events-polyfill.invalid/v1`)
  url.searchParams.set('principal', principal)
  url.searchParams.set('name', name)
  url.searchParams.set('arguments', canonicalJson(args))
  if (url.href.length > MAX_URL_LENGTH) {
    throw new Error(`The arguments are too long to subscribe to ${name} by webhook`)
  }
  return url.href
}

/** Reads such a URL. Anyone can write one, so verify the request to it first. */
export function subscriptionOf(url: string): { principal: string; target: SubscriptionTarget } {
  const { searchParams } = new URL(url)
  return {
    principal: searchParams.get('principal')!,
    target: {
      name: searchParams.get('name')!,
      arguments: JSON.parse(searchParams.get('arguments')!) as Record<string, unknown>,
    },
  }
}

/**
 * Gives each principal a host of their own, since the server limits how many new subscriptions
 * it verifies per host. 128 bits of a hash, as a host label takes 63 characters at most.
 */
async function hostLabelOf(principal: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(principal))
  // Without Node 24, this can be `new Uint8Array(digest, 0, 16).toHex()`.
  const bytes = Array.from(new Uint8Array(digest, 0, 16))
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
