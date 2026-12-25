import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { findEventType } from './find-event-type'

function event(name: string) {
  return { name, delivery: ['poll' as const], inputSchema: {}, payloadSchema: { type: 'object' } }
}

it('一覧から名前の一致するイベントを返す', async () => {
  const list = vi.fn<EventsClientExtension['list']>().mockResolvedValue({
    events: [event('issues.closed'), event('issues')],
  })
  expect(await findEventType({ list }, 'issues')).toEqual(event('issues'))
  expect(list).toHaveBeenCalledOnce()
})

it('呼ぶたびに一覧を取り直し、消えたイベントは返さない', async () => {
  const list = vi
    .fn<EventsClientExtension['list']>()
    .mockResolvedValueOnce({ events: [event('issues')] })
    .mockResolvedValueOnce({ events: [] })
  expect(await findEventType({ list }, 'issues')).toEqual(event('issues'))
  expect(await findEventType({ list }, 'issues')).toBeUndefined()
  expect(list).toHaveBeenCalledTimes(2)
})

it('一覧取得に失敗したら再試行せず元のエラーを返す', async () => {
  const error = new Error('list failed')
  const list = vi.fn<EventsClientExtension['list']>().mockRejectedValue(error)
  await expect(findEventType({ list }, 'issues')).rejects.toBe(error)
  expect(list).toHaveBeenCalledOnce()
})
