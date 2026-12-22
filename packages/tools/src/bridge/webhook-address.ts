import { targetKey } from './subscription-key'
import type { SubscriptionTarget } from './types'

/** Matches the host of every address made here. */
export const WEBHOOK_HOST_PATTERN = ':owner.pipe.invalid'

/**
 * The callback URL of one subscription, the same each time, so nothing has to remember it.
 * Each principal has a host of its own because the SDK limits verifications per host.
 */
export async function webhookAddress(
  principal: string,
  target: SubscriptionTarget,
): Promise<string> {
  const [owner, subscription] = await Promise.all([hash(principal), hash(targetKey(target))])
  const url = new URL(`https://${owner}.pipe.invalid/${subscription}`)
  url.searchParams.set('principal', principal)
  return url.href
}

/** Whose webhook this is. Trust it only once the request is verified: the secret covers the URL. */
export function principalOfAddress(url: string): string {
  return new URL(url).searchParams.get('principal') ?? ''
}

async function hash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  // 128 bits, short enough for one host label.
  return Array.from(new Uint8Array(digest, 0, 16), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}
