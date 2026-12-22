// Matches the rotation grace period of EventsExtension 2.6.
const graceMs = 300_000
// EventsExtension 2.6 retries a delivery for about 7.5 minutes, so one may arrive after the end.
const lateDeliveryMs = 600_000

/** A subscription's current key and, for a grace period, the one it replaced. */
export type KeyRecord = {
  current: string
  previous?: { secret: string; expiresAt: number }
  /** When both keys stop being valid. Absent when the subscription never ends. */
  expiresAt?: number
}

export function rotate(
  old: KeyRecord | undefined,
  current: string,
  refreshBefore: string | null,
): KeyRecord {
  const expiresAt = keysExpireAt(refreshBefore)
  if (!old) return { current, expiresAt }
  // Binding the same key again only moves the end. It must not extend the replaced key.
  if (old.current === current) return { ...old, expiresAt }
  return { current, previous: { secret: old.current, expiresAt: Date.now() + graceMs }, expiresAt }
}

/** Drops the replaced key once its grace period is over. Returns the same record otherwise. */
export function dropExpiredPrevious(record: KeyRecord): KeyRecord {
  if (!record.previous || Date.now() < record.previous.expiresAt) return record
  return { current: record.current, expiresAt: record.expiresAt }
}

function keysExpireAt(refreshBefore: string | null): number | undefined {
  if (refreshBefore === null) return undefined
  const end = Date.parse(refreshBefore)
  // NaN would compare as never expired.
  if (Number.isNaN(end)) throw new RangeError(`refreshBefore is not a date: ${refreshBefore}`)
  return end + lateDeliveryMs
}
