import { subscriptionKey } from '../subscription-key'
import type { SubscriptionTarget } from '../types'

/** Matches the host of every URL made here. */
export const WEBHOOK_URL_HOSTS = '*.bridge.invalid'

/** The longest callback URL the server accepts. */
const MAX_URL_LENGTH = 2048

/**
 * The callback URL of a subscription. It says whose and which one it is, so nothing has to
 * remember that. The same subscription always gets the same URL.
 *
 * The host is only there to give each principal their own: the server limits how many new
 * subscriptions it verifies per host.
 *
 * @throws {Error} when the arguments do not fit in a URL.
 */
export async function webhookUrlOf(principal: string, target: SubscriptionTarget): Promise<string> {
  const path = toBase64Url(new TextEncoder().encode(subscriptionKey(principal, target)))
  const url = `https://${await hostLabelOf(principal)}.bridge.invalid/${path}`
  if (url.length > MAX_URL_LENGTH) {
    throw new Error(`The arguments are too long to subscribe to ${target.name} by webhook`)
  }
  return url
}

/** Reads such a URL. Anyone can write one, so verify the request to it first. */
export function subscriptionOf(url: string): { principal: string; target: SubscriptionTarget } {
  const key = new TextDecoder().decode(fromBase64Url(new URL(url).pathname.slice(1)))
  const [principal, name, args] = JSON.parse(key) as [string, string, Record<string, unknown>]
  return { principal, target: { name, arguments: args } }
}

/** 128 bits of a hash, since a host label takes 63 characters at most. */
async function hostLabelOf(principal: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(principal))
  const bytes = Array.from(new Uint8Array(digest, 0, 16))
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function toBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}
