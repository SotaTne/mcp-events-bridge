import { describe, expect, it, vi } from 'vitest'
import { createEventDelivery } from './event-delivery'
import { createEventKeeperByPrincipal } from './event-keeper-by-principal'
import { createMemoryEventStore } from './memory-event-store'
import type { Connector, SubscriptionEnd, SubscriptionGap } from './types'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const event = {
  eventId: 'upstream_1',
  name: 'todo.created',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title: '牛乳を買う' },
  _meta: { 'example.com/trace': 'abc' },
}
const aliceOnCodex = { principal: 'alice', destination: 'codex' }
const failure = new Error('down')
const nextFailure = new Error('queue down')

type Options = Partial<Parameters<typeof createEventDelivery>[0]>

function setUp(options: Options = {}) {
  const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
  const sendMessage = vi.fn<Connector['sendMessage']>()
  const createConnector = vi.fn(() => ({ sendMessage }))
  const onError = vi.fn()
  return {
    keeper,
    createConnector,
    sendMessage,
    onError,
    ...createEventDelivery({ keeper, createConnector, onError, ...options }),
  }
}

describe('deliver: 届いたイベントを預けて、知らせる', () => {
  it('届け先のコネクタを作って参照だけを送り、その id で、本人がサーバーの送った内容を全部読める', async () => {
    const { keeper, createConnector, sendMessage, deliver } = setUp()
    await deliver(aliceOnCodex, target, event)
    expect(createConnector.mock.calls).toEqual([[aliceOnCodex]])
    const [message] = sendMessage.mock.calls[0]!
    expect(message).toEqual({
      text: `[mcp-events:events_read_by_id] todo.created id=${message.id}`,
      id: expect.any(String),
    })
    expect(await keeper.read('alice', message.id)).toMatchObject(event)
  })

  it('預けられなければ、もう一度送ってもらえるように失敗を返し、誰にも知らせない', async () => {
    const store = createMemoryEventStore()
    vi.spyOn(store, 'putIfAbsent').mockRejectedValue(failure)
    const keeper = createEventKeeperByPrincipal(store)
    const onNotifyFail = vi.fn()
    const { deliver, sendMessage, onError } = setUp({ keeper, onNotifyFail })
    await expect(deliver(aliceOnCodex, target, event)).rejects.toBe(failure)
    for (const told of [sendMessage, onNotifyFail, onError]) expect(told).not.toHaveBeenCalled()
  })

  // 預けてあるので、もう一度送ってもらう必要はない。だから失敗を返さない。
  describe('知らせるのに失敗したら', () => {
    const createConnector = () => ({
      async sendMessage() {
        throw failure
      },
    })

    it.each<[string, Options['createConnector']]>([
      ['送れない', createConnector],
      [
        'コネクタの登録がもうない',
        () => {
          throw failure
        },
      ],
    ])('onNotifyFail に、誰に何を送れなかったかを渡す: %s', async (_, createConnector) => {
      const onNotifyFail = vi.fn<NonNullable<Options['onNotifyFail']>>()
      const { keeper, deliver, onError } = setUp({ createConnector, onNotifyFail })
      await deliver(aliceOnCodex, target, event)
      expect(onNotifyFail.mock.calls).toEqual([
        [failure, { ...aliceOnCodex, text: expect.any(String), id: expect.any(String) }],
      ])
      expect(await keeper.read('alice', onNotifyFail.mock.calls[0]![1].id)).not.toBeNull()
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
      const { deliver, onError } = setUp({ createConnector, onNotifyFail })
      await deliver(aliceOnCodex, target, event)
      expect(onError.mock.calls).toEqual([[expected]])
    })
  })
})

describe('deliver: 同じイベントがもう一度届いたとき', () => {
  it('知らせ終えていれば、別のプロセスでも、もう知らせない', async () => {
    const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
    const [first, second] = [setUp({ keeper }), setUp({ keeper })]
    await first.deliver(aliceOnCodex, target, event)
    await second.deliver(aliceOnCodex, target, event)
    expect(first.sendMessage).toHaveBeenCalledTimes(1)
    expect(second.sendMessage).not.toHaveBeenCalled()
  })

  it('知らせ終える前に止まっていれば、別のプロセスが同じ id で知らせる', async () => {
    const keeper = createEventKeeperByPrincipal(createMemoryEventStore())
    const [first, second] = [setUp({ keeper }), setUp({ keeper })]
    first.sendMessage.mockReturnValue(new Promise(() => {}))
    void first.deliver(aliceOnCodex, target, event)
    await vi.waitFor(() => expect(first.sendMessage).toHaveBeenCalled())
    await second.deliver(aliceOnCodex, target, event)
    expect(second.sendMessage.mock.calls).toEqual(first.sendMessage.mock.calls)
  })

  it('知らせるのに失敗していれば、もう一度試す', async () => {
    const { deliver, sendMessage } = setUp()
    sendMessage.mockRejectedValueOnce(failure)
    for (let count = 0; count < 3; count += 1) await deliver(aliceOnCodex, target, event)
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('同時に届いても、知らせるのは 1 回だけ', async () => {
    const { deliver, sendMessage } = setUp()
    await Promise.all([1, 2].map(() => deliver(aliceOnCodex, target, event)))
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })

  it('知らせるのに時間がかかっても、ほかのイベントやほかの人は待たせない', async () => {
    const { deliver, sendMessage } = setUp()
    sendMessage.mockReturnValueOnce(new Promise(() => {}))
    void deliver(aliceOnCodex, target, event)
    await deliver(aliceOnCodex, target, { ...event, eventId: 'upstream_2' })
    await deliver({ principal: 'bob' }, target, event)
    expect(sendMessage).toHaveBeenCalledTimes(3)
  })

  // もう知らせてあるので、サーバーに送り直してもらう必要はない。
  it('印を付けられなくても、失敗を返さず、onError に伝える', async () => {
    const store = createMemoryEventStore()
    vi.spyOn(store, 'markNotified').mockRejectedValue(failure)
    const { deliver, onError } = setUp({ keeper: createEventKeeperByPrincipal(store) })
    await deliver(aliceOnCodex, target, event)
    expect(onError.mock.calls).toEqual([[failure]])
  })
})

describe('reportGap: イベントが抜けたかもしれないことを伝える', () => {
  const gap: SubscriptionGap = {
    ...aliceOnCodex,
    name: 'todo.created',
    arguments: { project: '仕事' },
  }

  it('誰のどの購読かを onSubscriptionGap に伝え、同じことをほかには伝えない', async () => {
    const onSubscriptionGap = vi.fn()
    const { reportGap, sendMessage, onError } = setUp({ onSubscriptionGap })
    await reportGap(gap)
    expect(onSubscriptionGap.mock.calls).toEqual([[gap]])
    for (const told of [sendMessage, onError]) expect(told).not.toHaveBeenCalled()
  })

  it('onSubscriptionGap がなければ、エージェントに伝える。毎回、別の id を付ける', async () => {
    const { reportGap, createConnector, sendMessage, onError } = setUp()
    await reportGap(gap)
    await reportGap(gap)
    const [first, second] = sendMessage.mock.calls.map(([message]) => message)
    expect(createConnector.mock.calls).toEqual([[aliceOnCodex], [aliceOnCodex]])
    expect(first).toEqual({
      text: 'Some todo.created events may have been missed. Check how things are now.',
      id: expect.any(String),
    })
    expect(second!.id).not.toBe(first!.id)
    expect(onError).not.toHaveBeenCalled()
  })

  it('エージェントに伝えられなければ、onNotifyFail に渡す', async () => {
    const onNotifyFail = vi.fn()
    const sendMessage = () => Promise.reject(failure)
    const { reportGap } = setUp({ createConnector: () => ({ sendMessage }), onNotifyFail })
    await reportGap(gap)
    expect(onNotifyFail.mock.calls).toMatchObject([[failure, aliceOnCodex]])
  })

  it('onSubscriptionGap の失敗は onError に伝える', async () => {
    const { reportGap, onError } = setUp({
      onSubscriptionGap() {
        throw nextFailure
      },
    })
    await reportGap(gap)
    expect(onError.mock.calls).toEqual([[nextFailure]])
  })
})

describe('reportEnd: 購読の終わりを伝える', () => {
  const terminated: SubscriptionEnd = {
    ...aliceOnCodex,
    name: 'todo.created',
    reason: 'terminated',
    error: failure,
  }
  const unsubscribed: SubscriptionEnd = {
    ...aliceOnCodex,
    name: 'todo.created',
    reason: 'unsubscribed',
  }

  it('onSubscriptionEnd に伝え、同じことをほかには伝えない', async () => {
    const onSubscriptionEnd = vi.fn()
    const { reportEnd, sendMessage, onError } = setUp({ onSubscriptionEnd })
    await reportEnd(terminated)
    expect(onSubscriptionEnd.mock.calls).toEqual([[terminated]])
    for (const told of [sendMessage, onError]) expect(told).not.toHaveBeenCalled()
  })

  it('onSubscriptionEnd がなければ、サーバーが終わらせたときだけ、エージェントに伝える', async () => {
    const { reportEnd, createConnector, sendMessage, onError } = setUp()
    await reportEnd(unsubscribed)
    await reportEnd({ ...unsubscribed, reason: 'expired' })
    expect(sendMessage).not.toHaveBeenCalled()
    await reportEnd(terminated)
    expect(sendMessage.mock.calls).toEqual([
      [
        {
          text: 'The server ended your subscription to todo.created, so no more events come. Subscribe again if you still need them.',
          id: expect.any(String),
        },
      ],
    ])
    expect(createConnector.mock.calls).toEqual([[aliceOnCodex]])
    // サーバーの書いた理由は、指示と読まれるかもしれないので、エージェントには渡さない。
    expect(onError.mock.calls).toEqual([[failure]])
  })

  it('onSubscriptionEnd の失敗は onError に伝える', async () => {
    const { reportEnd, onError } = setUp({
      onSubscriptionEnd() {
        throw nextFailure
      },
    })
    await reportEnd(unsubscribed)
    expect(onError.mock.calls).toEqual([[nextFailure]])
  })
})
