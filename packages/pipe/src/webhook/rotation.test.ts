import { afterEach, expect, it, vi } from 'vitest'
import { activeKeys, isExpired, rotate } from './rotation'

afterEach(() => {
  vi.useRealTimers()
})

it('uses only the current key when nothing was replaced', () => {
  expect(activeKeys(rotate(undefined, 'first', null))).toEqual(['first'])
})

it('keeps the replaced key for the five-minute grace period only', () => {
  vi.useFakeTimers()
  const record = rotate(rotate(undefined, 'old', null), 'new', null)
  expect(activeKeys(record)).toEqual(['new', 'old'])

  vi.advanceTimersByTime(299_999)
  expect(activeKeys(record)).toEqual(['new', 'old'])

  vi.advanceTimersByTime(1)
  expect(activeKeys(record)).toEqual(['new'])
})

it('expires ten minutes after the subscription ends, to cover late deliveries', () => {
  vi.useFakeTimers()
  const inOneHour = new Date(Date.now() + 3_600_000).toISOString()
  const record = rotate(undefined, 'key', inOneHour)

  vi.advanceTimersByTime(3_600_000 + 599_999)
  expect(isExpired(record)).toBe(false)

  vi.advanceTimersByTime(1)
  expect(isExpired(record)).toBe(true)
  expect(isExpired(rotate(undefined, 'key', null))).toBe(false)
})

it('refuses an end that is not a date', () => {
  expect(() => rotate(undefined, 'key', 'soon')).toThrow(RangeError)
})
