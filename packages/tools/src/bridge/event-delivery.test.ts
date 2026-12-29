import { createMemoryStore } from '@mcp-events-polyfill/core'
import { describe, expect, it, vi } from 'vitest'
import { createEventDelivery } from './event-delivery'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import type { SubscriptionEnd, SubscriptionGap } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const event = {
  eventId: 'upstream_1',
  name: 'todo.created',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title: '牛乳を買う' },
  _meta: { 'example.com/trace': 'abc' },
}
const failure = new Error('down')
const nextFailure = new Error('queue down')

type Options = Partial<Parameters<typeof createEventDelivery>[0]>

function setUp(options: Options = {}) {
  const keeper = createEventKeeperByPrincipal(createMemoryStore())
  const notify = vi.fn()
  const onError = vi.fn()
  return {
    keeper,
    notify,
    onError,
    ...createEventDelivery({ keeper, notify, onError, ...options }),
  }
}

describe('deliver: 届いたイベントを預けて、知らせる', () => {
  it('知らせた ref で、本人がサーバーの送った内容を全部読める', async () => {
    const { keeper, notify, deliver } = setUp()
    await deliver('alice', target, event)
    const [ref, context] = notify.mock.calls[0]!
    expect(context).toEqual({ principal: 'alice' })
    expect(await keeper.read('alice', ref.id)).toMatchObject(event)
  })

  it('預けられなければ、もう一度送ってもらえるように失敗を返し、誰にも知らせない', async () => {
    const put = vi.fn().mockRejectedValue(failure)
    const keeper = createEventKeeperByPrincipal({ put, get: async () => null })
    const onNotifyFail = vi.fn()
    const { deliver, notify, onError } = setUp({ keeper, onNotifyFail })
    await expect(deliver('alice', target, event)).rejects.toBe(failure)
    for (const told of [notify, onNotifyFail, onError]) expect(told).not.toHaveBeenCalled()
  })

  // 預けてあるので、もう一度送ってもらう必要はない。だから失敗を返さない。
  describe('知らせるのに失敗したら', () => {
    const notify = async () => {
      throw failure
    }

    it('onNotifyFail に ref を渡す', async () => {
      const onNotifyFail = vi.fn()
      const { keeper, deliver, onError } = setUp({ notify, onNotifyFail })
      await deliver('alice', target, event)
      expect(onNotifyFail.mock.calls).toEqual([
        [failure, { principal: 'alice', ref: expect.any(Object) }],
      ])
      const { ref } = onNotifyFail.mock.calls[0]![1]
      expect(await keeper.read('alice', ref.id)).not.toBeNull()
      expect(onError).not.toHaveBeenCalled()
    })

    it.each<[string, Options['onNotifyFail'], Error]>([
      ['onNotifyFail がなければ、その失敗', undefined, failure],
      [
        'onNotifyFail も失敗すれば、後の失敗',
        () => {
          throw nextFailure
        },
        nextFailure,
      ],
    ])('onError に伝える: %s', async (_, onNotifyFail, expected) => {
      const { deliver, onError } = setUp({ notify, onNotifyFail })
      await deliver('alice', target, event)
      expect(onError.mock.calls).toEqual([[expected]])
    })
  })
})

describe('reportGap: イベントが抜けたかもしれないことを伝える', () => {
  const gap: SubscriptionGap = {
    principal: 'alice',
    name: 'todo.created',
    arguments: { project: '仕事' },
  }

  it('誰のどの購読かを onSubscriptionGap に伝え、同じことを onError には伝えない', () => {
    const onSubscriptionGap = vi.fn()
    const { reportGap, onError } = setUp({ onSubscriptionGap })
    reportGap(gap)
    expect(onSubscriptionGap.mock.calls).toEqual([[gap]])
    expect(onError).not.toHaveBeenCalled()
  })

  it('onSubscriptionGap がなければ、onError に伝える', () => {
    const { reportGap, onError } = setUp()
    reportGap(gap)
    expect(onError.mock.calls).toMatchObject([
      [{ message: 'Some todo.created events may have been missed' }],
    ])
  })

  it('onSubscriptionGap の失敗は onError に伝える', async () => {
    const { reportGap, onError } = setUp({
      onSubscriptionGap() {
        throw nextFailure
      },
    })
    reportGap(gap)
    await vi.waitFor(() => expect(onError.mock.calls).toEqual([[nextFailure]]))
  })
})

describe('reportEnd: 購読の終わりを伝える', () => {
  const terminated: SubscriptionEnd = {
    principal: 'alice',
    name: 'todo.created',
    reason: 'terminated',
    error: failure,
  }
  const unsubscribed: SubscriptionEnd = {
    principal: 'alice',
    name: 'todo.created',
    reason: 'unsubscribed',
  }

  it('onSubscriptionEnd に伝え、同じことを onError には伝えない', () => {
    const onSubscriptionEnd = vi.fn()
    const { reportEnd, onError } = setUp({ onSubscriptionEnd })
    reportEnd(terminated)
    expect(onSubscriptionEnd.mock.calls).toEqual([[terminated]])
    expect(onError).not.toHaveBeenCalled()
  })

  it('onSubscriptionEnd がなければ、エラーで終わったときだけ onError に伝える', () => {
    const { reportEnd, onError } = setUp()
    reportEnd(unsubscribed)
    expect(onError).not.toHaveBeenCalled()
    reportEnd(terminated)
    expect(onError.mock.calls).toEqual([[failure]])
  })

  it('onSubscriptionEnd の失敗は onError に伝える', async () => {
    const { reportEnd, onError } = setUp({
      onSubscriptionEnd() {
        throw nextFailure
      },
    })
    reportEnd(unsubscribed)
    await vi.waitFor(() => expect(onError.mock.calls).toEqual([[nextFailure]]))
  })
})
