import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dropExpiredPrevious, rotate } from './rotation'

const now = Date.parse('2026-01-01T00:00:00Z')
beforeEach(() => {
  vi.useFakeTimers({ now })
})
afterEach(() => {
  vi.useRealTimers()
})

it('has only the current key when nothing was replaced', () => {
  expect(rotate(undefined, 'first', null)).toEqual({ current: 'first' })
})

it('keeps the replaced key for the five-minute grace period only', () => {
  const record = rotate(rotate(undefined, 'old', null), 'new', null)
  expect(record).toEqual({ current: 'new', previous: { secret: 'old', expiresAt: now + 300_000 } })

  vi.advanceTimersByTime(299_999)
  expect(dropExpiredPrevious(record)).toBe(record)

  vi.advanceTimersByTime(1)
  expect(dropExpiredPrevious(record)).toEqual({ current: 'new' })
})

it('expires ten minutes after the subscription ends, to cover late deliveries', () => {
  expect(rotate(undefined, 'key', '2026-01-01T01:00:00Z').expiresAt).toBe(now + 3_600_000 + 600_000)
})

it('moves the end without extending the replaced key when the same key is bound again', () => {
  const record = rotate(rotate(undefined, 'old', null), 'new', null)
  vi.advanceTimersByTime(1000)
  expect(rotate(record, 'new', '2026-01-01T01:00:00Z')).toEqual({
    ...record,
    expiresAt: now + 3_600_000 + 600_000,
  })
})

it('refuses an end that is not a date', () => {
  expect(() => rotate(undefined, 'key', 'soon')).toThrow(RangeError)
})
