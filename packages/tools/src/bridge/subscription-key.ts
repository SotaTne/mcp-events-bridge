import type { Recipient, SubscriptionTarget } from './types'

/** The same text for the same subscription, whatever order its arguments' keys are in. */
export function subscriptionKey(
  { principal, destination }: Recipient,
  { name, arguments: args = {} }: SubscriptionTarget,
): string {
  return canonicalJson([principal, name, args, ...(destination === undefined ? [] : [destination])])
}

/** JSON with the keys of every object in order. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, nested: unknown) =>
    nested !== null && typeof nested === 'object' && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => (a < b ? -1 : 1)))
      : nested,
  )
}
