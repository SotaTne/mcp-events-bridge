// Matches the rotation grace period of EventsExtension 2.6.
const graceMs = 300_000

/** A subscription's current key and, for a grace period, the one it replaced. */
export type KeyRecord = { current: string; previous?: string; previousExpiresAt: number }

export function rotate(old: KeyRecord | undefined, current: string): KeyRecord {
  return { current, previous: old?.current, previousExpiresAt: Date.now() + graceMs }
}

export function activeKeys(record: KeyRecord): string[] {
  if (record.previous && Date.now() < record.previousExpiresAt)
    return [record.current, record.previous]
  return [record.current]
}
