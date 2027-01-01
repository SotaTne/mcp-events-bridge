import { keyedHashOf } from '../../webhook/keyed-hash'
import { shortHexOf } from '../hash'
import { canonicalJson, subscriptionKey } from '../subscription-key'
import type { Recipient, SubscriptionTarget } from '../types'

const DOMAIN = 'mcp-events-polyfill.invalid'

/** Matches the host of every URL made here. */
export const WEBHOOK_URL_HOSTS = `*.${DOMAIN}`

/** The longest callback URL the server accepts. */
const MAX_URL_LENGTH = 2048

/**
 * The callback URL of a subscription. It says whose and which one it is, so nothing has to
 * remember that. The same subscription always gets the same URL, until the master secret changes.
 *
 * The server keeps the URL with the subscription. If it came out differently one day, older
 * subscriptions could be neither renewed nor ended, so a new form needs a new version.
 *
 * @throws {Error} when the arguments and the destination do not fit in a URL.
 */
export async function webhookUrlOf(
  recipient: Recipient,
  target: SubscriptionTarget,
  masterSecret: string,
): Promise<string> {
  const { name, arguments: args = {} } = target
  // A host of its own, since the server verifies only so many new ones a minute per host. Nobody can
  // guess it, or they could use those up to keep this subscription from starting. A hash is enough,
  // as nothing is read back from it, and short enough: a label takes 63 characters at most.
  const key = subscriptionKey(recipient, target)
  const hash = await keyedHashOf(key, { masterSecret, purpose: 'webhook host' })
  const host = `${shortHexOf(hash)}.${DOMAIN}`
  const url = new URL(`https://${host}/v1`)
  url.searchParams.set('principal', recipient.principal)
  url.searchParams.set('name', name)
  url.searchParams.set('arguments', canonicalJson(args))
  if (recipient.destination !== undefined) {
    url.searchParams.set('destination', recipient.destination)
  }
  if (url.href.length > MAX_URL_LENGTH) {
    throw new Error(
      `The arguments, or the destination, are too long to subscribe to ${name} by webhook`,
    )
  }
  return url.href
}

/**
 * Whether the URL was made here with this master secret, and not with an earlier one, whose
 * webhooks are refused now, or by a client that takes webhooks itself.
 */
export async function isWebhookUrl(url: string, masterSecret: string): Promise<boolean> {
  if (!new URL(url).hostname.endsWith(`.${DOMAIN}`)) return false
  const { recipient, target } = subscriptionOf(url)
  return url === (await webhookUrlOf(recipient, target, masterSecret))
}

/** Reads such a URL. Anyone can write one, so verify the request to it first. */
export function subscriptionOf(url: string): { recipient: Recipient; target: SubscriptionTarget } {
  const { searchParams } = new URL(url)
  const destination = searchParams.get('destination')
  return {
    recipient: {
      principal: searchParams.get('principal')!,
      ...(destination !== null && { destination }),
    },
    target: {
      name: searchParams.get('name')!,
      arguments: JSON.parse(searchParams.get('arguments')!) as Record<string, unknown>,
    },
  }
}
