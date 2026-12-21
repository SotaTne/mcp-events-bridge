import { afterEach, expect, it, vi } from 'vitest'
import { activeKeys, rotate } from './rotation'

afterEach(() => {
  vi.useRealTimers()
})

it('uses only the current key when nothing was replaced', () => {
  expect(activeKeys(rotate(undefined, 'first'))).toEqual(['first'])
})

it('keeps the replaced key for the five-minute grace period only', () => {
  vi.useFakeTimers()
  const record = rotate(rotate(undefined, 'old'), 'new')
  expect(activeKeys(record)).toEqual(['new', 'old'])

  vi.advanceTimersByTime(299_999)
  expect(activeKeys(record)).toEqual(['new', 'old'])

  vi.advanceTimersByTime(1)
  expect(activeKeys(record)).toEqual(['new'])
})
