// Matches the rotation grace period of EventsExtension 2.6.
const graceMs = 300_000
// EventsExtension 2.6 retries a delivery for about 7.5 minutes, so one may arrive after the end.
const lateDeliveryMs = 600_000

/** A subscription's current key and, for a grace period, the one it replaced. */
export type KeyRecord = {
  current: string
  previous?: string
  previousExpiresAt: number
  /** When both keys stop being valid. Absent when the subscription never ends. */
  keepUntil?: number
}

export function rotate(
  old: KeyRecord | undefined,
  current: string,
  refreshBefore: string | null,
): KeyRecord {
  const keepUntil = keepUntilAfter(refreshBefore)
  // Binding the same key again only moves the end. It must not extend the replaced key.
  if (old?.current === current) return { ...old, keepUntil }
  return { current, previous: old?.current, previousExpiresAt: Date.now() + graceMs, keepUntil }
}

export function isExpired({ keepUntil }: KeyRecord): boolean {
  return keepUntil !== undefined && Date.now() >= keepUntil
}

export function activeKeys(record: KeyRecord): string[] {
  if (record.previous && Date.now() < record.previousExpiresAt)
    return [record.current, record.previous]
  return [record.current]
}

function keepUntilAfter(refreshBefore: string | null): number | undefined {
  if (refreshBefore === null) return undefined
  const end = Date.parse(refreshBefore)
  // NaN would compare as never expired.
  if (Number.isNaN(end)) throw new RangeError(`refreshBefore is not a date: ${refreshBefore}`)
  return end + lateDeliveryMs
}
