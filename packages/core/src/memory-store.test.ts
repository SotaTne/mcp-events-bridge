import { describe, expect, it } from 'vitest'
import type { StoredEvent } from './event'
import { createMemoryStore, DEFAULT_MAX_ENTRIES } from './memory-store'

describe('createMemoryStore', () => {
  it('isolates MemoryStore entries from caller mutation', async () => {
    const store = createMemoryStore()
    const data = { repo: 'owner/repo', tags: ['a'] }
    await store.put('evt_1', {
      refId: 'evt_1',
      name: 'github.push',
      data,
      receivedAt: '2026-12-14T00:00:00Z',
    })
    data.tags.push('mutated')

    const first = await store.get('evt_1')
    expect(first?.data).toEqual({ repo: 'owner/repo', tags: ['a'] })
    ;(first!.data as { tags: string[] }).tags.push('mutated')

    const second = await store.get('evt_1')
    expect(second?.data).toEqual({ repo: 'owner/repo', tags: ['a'] })
  })

  it('evicts oldest entries FIFO when MemoryStore exceeds maxEntries', async () => {
    expect(DEFAULT_MAX_ENTRIES).toBe(1000)

    const store = createMemoryStore({ maxEntries: 2 })
    const makeStored = (id: string): StoredEvent => ({
      refId: id,
      name: 'test.event',
      data: { id },
      receivedAt: '2026-12-14T00:00:00Z',
    })

    await store.put('evt_1', makeStored('evt_1'))
    await store.put('evt_2', makeStored('evt_2'))
    await store.put('evt_3', makeStored('evt_3'))

    await expect(store.get('evt_1')).resolves.toBeNull()
    await expect(store.get('evt_2')).resolves.not.toBeNull()
    await expect(store.get('evt_3')).resolves.not.toBeNull()

    const unbounded = createMemoryStore({ maxEntries: Number.POSITIVE_INFINITY })
    await unbounded.put('evt_a', makeStored('evt_a'))
    await expect(unbounded.get('evt_a')).resolves.not.toBeNull()
  })

  it('throws TypeError for invalid maxEntries', () => {
    expect(() => createMemoryStore({ maxEntries: 0 })).toThrow(TypeError)
    expect(() => createMemoryStore({ maxEntries: -5 })).toThrow(TypeError)
    expect(() => createMemoryStore({ maxEntries: 1.5 })).toThrow(TypeError)
  })
})
