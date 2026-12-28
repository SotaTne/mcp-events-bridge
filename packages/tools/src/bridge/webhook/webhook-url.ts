import { canonicalJson, subscriptionKey } from '../subscription-key'
import type { SubscriptionTarget } from '../types'

const DOMAIN = 'mcp-events-polyfill.invalid'

/** Matches the host of every URL made here. */
export const WEBHOOK_URL_HOSTS = `*.${DOMAIN}`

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
export async function webhookUrlOf(principal: string, target: SubscriptionTarget): Promise<string> {
  const { name, arguments: args = {} } = target
  const host = `${await hostLabelOf(principal, target)}.${DOMAIN}`
  const url = new URL(`https://${host}/v1`)
  url.searchParams.set('principal', principal)
  url.searchParams.set('name', name)
  url.searchParams.set('arguments', canonicalJson(args))
  if (url.href.length > MAX_URL_LENGTH) {
    throw new Error(`The arguments are too long to subscribe to ${name} by webhook`)
  }
  return url.href
}

/** Whether the URL was made here, and not by a client that takes webhooks itself. */
export function isWebhookUrl(url: string): boolean {
  return new URL(url).hostname.endsWith(`.${DOMAIN}`)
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
 * Gives each subscription a host of its own, since the server verifies only so many new ones a
 * minute per host. A hash is enough, as nothing is read back from the host: that is what the query
 * is for. 128 bits of it, as a host label takes 63 characters at most.
 */
async function hostLabelOf(principal: string, target: SubscriptionTarget): Promise<string> {
  const key = new TextEncoder().encode(subscriptionKey(principal, target))
  const digest = await crypto.subtle.digest('SHA-256', key)
  // Without Node 24, this can be `new Uint8Array(digest, 0, 16).toHex()`.
  const bytes = Array.from(new Uint8Array(digest, 0, 16))
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
