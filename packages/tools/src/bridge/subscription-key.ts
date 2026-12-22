import type { SubscriptionTarget } from './types'

/** The same text for the same event type and arguments, whatever order their keys are in. */
export function targetKey({ name, arguments: args = {} }: SubscriptionTarget): string {
  return JSON.stringify([name, args], (_, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  )
}
