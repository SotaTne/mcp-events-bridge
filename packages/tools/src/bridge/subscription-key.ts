import type { SubscriptionTarget } from './types'

/** The same text for the same subscription, whatever order its arguments' keys are in. */
export function subscriptionKey(
  principal: string,
  { name, arguments: args = {} }: SubscriptionTarget,
): string {
  return JSON.stringify([principal, name, args], (_, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  )
}
