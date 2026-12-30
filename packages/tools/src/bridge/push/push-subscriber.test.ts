import type { EventPipe, PushParams, PushStream } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { EventOccurrence } from '@modelcontextprotocol/client/ext/events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventDelivery } from '../event-delivery'
import type { CursorStore } from '../types'
import { createPushSubscriber } from './push-subscriber'

const now = Date.parse('2026-01-01T00:00:00Z')
const target = { name: 'todo.created', arguments: { project: '仕事' } }
const aliceOnCodex = { principal: 'alice', destination: 'codex' }
const bobOnCodex = { principal: 'bob', destination: 'codex' }
const ended = { ...aliceOnCodex, ...target }
const failure = new Error('down')

const signedInFor = (hours: number): AuthInfo => ({
  clientId: 'alice',
  token: `${hours} 時間`,
  scopes: [],
  expiresAt: now / 1000 + hours * 3600,
})
const alice = signedInFor(1)

const eventOf = (title: string): EventOccurrence => ({
  eventId: title,
  name: 'todo.created',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title },
  cursor: null,
})

/** Remembers one cursor, as every test here has one subscription at most. */
function createCursorStore(cursor: string | null = null) {
  let current = cursor
  return {
    get: vi.fn<CursorStore['get']>(async () => current),
    put: vi.fn<CursorStore['put']>(async (_, next) => void (current = next)),
    delete: vi.fn<CursorStore['delete']>(async () => void (current = null)),
    current: () => current,
  }
}

/** A server that opens a stream for each request. The test sends on it, or breaks it. */
function setUp({
  cursorStore,
  cursor = '3',
}: { cursorStore?: CursorStore; cursor?: string | null } = {}) {
  const connections: {
    /** What the pipe asks before each request, so also when it reconnects. */
    authInfoNow: () => AuthInfo | undefined
    params: PushParams
    server: ReadableStreamDefaultController<EventOccurrence>
    cancel: ReturnType<typeof vi.fn<PushStream['cancel']>>
  }[] = []
  const subscribePush = vi.fn<(params: PushParams) => Promise<void>>(async () => {})
  const pipeOf = (authInfoNow: () => AuthInfo | undefined) =>
    ({
      async subscribePush(params) {
        authInfoNow()
        await subscribePush(params)
        let server!: ReadableStreamDefaultController<EventOccurrence>
        const events = new ReadableStream<EventOccurrence>({ start: (it) => void (server = it) })
        const cancel = vi.fn(async () => {})
        connections.push({ authInfoNow, params, server, cancel })
        return Object.assign(events.values(), { cursor, cancel })
      },
    }) as Partial<EventPipe> as EventPipe
  const told = {
    deliver: vi.fn<EventDelivery['deliver']>(async () => {}),
    reportGap: vi.fn<EventDelivery['reportGap']>(async () => {}),
    reportEnd: vi.fn<EventDelivery['reportEnd']>(async () => {}),
    onError: vi.fn(),
  }
  return {
    ...told,
    ...createPushSubscriber({ pipeOf, cursorStore, ...told }),
    subscribePush,
    connections,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
})
afterEach(() => {
  vi.useRealTimers()
})

it('サーバーが抜けたと言えば、誰のどの購読かを伝える', async () => {
  const { subscribe, connections, reportGap } = setUp()
  await subscribe(aliceOnCodex, target, alice)
  connections[0]!.params.onGap!('cursor')
  expect(reportGap.mock.calls).toEqual([[{ ...aliceOnCodex, ...target }]])
})

describe('イベントを渡せない', () => {
  type SetUp = ReturnType<typeof setUp>
  const missed = { ...aliceOnCodex, ...target }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now })
  })

  /** Opens a stream, on which each of these events comes. */
  async function receive({ connections }: SetUp, ...titles: string[]) {
    const { server } = connections.at(-1)!
    for (const title of titles) server.enqueue(eventOf(title))
    await vi.advanceTimersByTimeAsync(0)
  }
  const delivered = ({ deliver }: SetUp) => deliver.mock.calls.map(([, , { eventId }]) => eventId)

  it('次へ進まずに接続を閉じ、間をおいて、手前の位置からつなぎ直す', async () => {
    const app = setUp()
    app.deliver.mockRejectedValueOnce(failure)
    await app.subscribe(aliceOnCodex, { ...target, cursor: '1' }, alice)
    await receive(app, '4', '5')
    expect(delivered(app)).toEqual(['4'])
    expect(app.onError.mock.calls).toEqual([[failure]])
    expect(() => app.connections[0]!.server.enqueue(eventOf('6'))).toThrow()

    await vi.advanceTimersByTimeAsync(4_999)
    expect(app.connections).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(app.connections[1]!.params).toMatchObject({ ...target, cursor: '3' })
    await receive(app, '4', '5')
    expect(delivered(app)).toEqual(['4', '4', '5'])
    expect(app.reportGap).not.toHaveBeenCalled()
    expect(app.reportEnd).not.toHaveBeenCalled()
  })

  it('同じイベントを 5 回渡せなければ、抜けたと伝え、次へ進む', async () => {
    const app = setUp()
    app.deliver.mockImplementation(async (_, __, { eventId }) => {
      if (eventId === '4') throw failure
    })
    await app.subscribe(aliceOnCodex, target, alice)
    for (const wait of [5_000, 30_000, 120_000, 300_000]) {
      await receive(app, '4', '5')
      expect(app.reportGap).not.toHaveBeenCalled()
      const opened = app.connections.length
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(app.connections).toHaveLength(opened)
      await vi.advanceTimersByTimeAsync(1)
      expect(app.connections).toHaveLength(opened + 1)
    }
    await receive(app, '4', '5')
    expect(delivered(app)).toEqual(['4', '4', '4', '4', '4', '5'])
    expect(app.reportGap.mock.calls).toEqual([[missed]])
    expect(app.connections).toHaveLength(5)
  })

  it('つなぎ直した先で、サーバーが抜けたと言えば伝える', async () => {
    const app = setUp()
    app.deliver.mockRejectedValueOnce(failure)
    await app.subscribe(aliceOnCodex, target, alice)
    await receive(app, '4')
    await vi.advanceTimersByTimeAsync(5_000)
    app.connections[1]!.params.onGap!('cursor')
    expect(app.reportGap.mock.calls).toEqual([[missed]])
  })

  it.each([['3'], [null]])(
    '渡している途中に解除されていれば、何もしない: 位置が %s',
    async (cursor) => {
      const app = setUp({ cursor })
      let fail!: (error: Error) => void
      app.deliver.mockReturnValueOnce(new Promise((_, reject) => void (fail = reject)))
      await app.subscribe(aliceOnCodex, target, alice)
      await receive(app, '4')
      await app.unsubscribe(aliceOnCodex, target, alice)
      fail(failure)
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)
      expect(app.reportGap).not.toHaveBeenCalled()
    },
  )

  it('回数は、イベントごとに数える', async () => {
    const app = setUp()
    app.deliver.mockRejectedValue(failure)
    await app.subscribe(aliceOnCodex, target, alice)
    await receive(app, '4')
    await vi.advanceTimersByTimeAsync(5_000)
    app.deliver.mockResolvedValueOnce()
    await receive(app, '4', '5')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(app.connections).toHaveLength(3)
  })

  it('位置を持たない種類は、送り直してもらえないので、抜けたと伝え、次へ進む', async () => {
    const app = setUp({ cursor: null })
    app.deliver.mockRejectedValueOnce(failure)
    await app.subscribe(aliceOnCodex, target, alice)
    await receive(app, '4', '5')
    expect(delivered(app)).toEqual(['4', '5'])
    expect(app.reportGap.mock.calls).toEqual([[missed]])
    expect(app.connections).toHaveLength(1)
  })

  it('古いものを飛ばす設定は、つなぎ直しても、購読した時から数える', async () => {
    const app = setUp()
    app.deliver.mockRejectedValueOnce(failure)
    await app.subscribe(aliceOnCodex, { ...target, cursor: '1', maxAgeMs: 1_000 }, alice)
    await receive(app, '4')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(app.connections[1]!.params.maxAgeMs).toBe(6_000)
  })

  describe('つなぎ直すのを待つ間', () => {
    async function waiting(cursorStore?: CursorStore) {
      const app = setUp({ cursorStore })
      app.deliver.mockRejectedValueOnce(failure)
      await app.subscribe(aliceOnCodex, target, alice)
      await receive(app, '4')
      return app
    }

    it('解除すれば、つなぎ直さない', async () => {
      const app = await waiting()
      expect(await app.unsubscribe(aliceOnCodex, target, alice)).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.connections).toHaveLength(1)
      expect(app.reportEnd.mock.calls).toEqual([[{ ...ended, reason: 'unsubscribed' }]])
    })

    it('解除して購読し直しても、新しい購読を邪魔しない', async () => {
      const app = await waiting()
      await app.unsubscribe(aliceOnCodex, target, alice)
      await app.subscribe(aliceOnCodex, target, alice)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.connections).toHaveLength(2)
      await receive(app, '5')
      expect(delivered(app)).toEqual(['4', '5'])
      expect(app.reportEnd).toHaveBeenCalledTimes(1)
    })

    it('今ある購読に入れ、更新もでき、新しい認証でつなぎ直す', async () => {
      const cursorStore = createCursorStore()
      const app = await waiting(cursorStore)
      expect(await app.subscriptionsOf('alice', alice)).toMatchObject([target])
      await app.subscribe(aliceOnCodex, target, signedInFor(2))
      expect(cursorStore.current()).toBe('3')
      expect(app.connections).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.connections[1]!.authInfoNow()).toEqual(signedInFor(2))
    })

    it('認証が切れれば、つなぎ直さずに終わる', async () => {
      const app = await waiting()
      vi.setSystemTime(now + 3600_000)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.connections).toHaveLength(1)
      expect(app.reportEnd.mock.calls).toEqual([[{ ...ended, reason: 'expired' }]])
    })

    it('つなぎ直しを断られれば、理由とともに終わる', async () => {
      const app = await waiting()
      const refused = new Error('refused')
      app.subscribePush.mockRejectedValueOnce(refused)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(app.reportEnd.mock.calls).toEqual([
        [{ ...ended, reason: 'terminated', error: refused }],
      ])
    })

    it('つなぎ直している途中に解除して購読し直せば、前のつなぎ直しを断られても、新しい購読は続く', async () => {
      const app = await waiting()
      let refuse!: (error: Error) => void
      app.subscribePush.mockReturnValueOnce(new Promise((_, reject) => void (refuse = reject)))
      await vi.advanceTimersByTimeAsync(5_000)
      await app.unsubscribe(aliceOnCodex, target, alice)
      await app.subscribe(aliceOnCodex, target, alice)
      refuse(failure)
      await vi.advanceTimersByTimeAsync(0)
      expect(await app.subscriptionsOf('alice', alice)).toHaveLength(1)
      expect(app.reportEnd).toHaveBeenCalledTimes(1)
    })

    it('つなぎ直している途中に解除すれば、つながった後に閉じる', async () => {
      const app = await waiting()
      let open!: () => void
      app.subscribePush.mockReturnValueOnce(new Promise((resolve) => void (open = resolve)))
      await vi.advanceTimersByTimeAsync(5_000)
      await app.unsubscribe(aliceOnCodex, target, alice)
      open()
      await vi.advanceTimersByTimeAsync(0)
      expect(app.connections[1]!.cancel).toHaveBeenCalledTimes(1)
      expect(app.reportEnd).toHaveBeenCalledTimes(1)
    })
  })
})

describe('同じ内容で購読し直す', () => {
  it('同時に頼んでも、サーバーに頼むのは 1 回だけ', async () => {
    const { subscribe, subscribePush, reportEnd } = setUp()
    await Promise.all([
      subscribe(aliceOnCodex, target, alice),
      subscribe(aliceOnCodex, target, alice),
    ])
    expect(subscribePush).toHaveBeenCalledTimes(1)
    expect(reportEnd).not.toHaveBeenCalled()
  })

  it('つなぎ直すときは、新しい認証を使う', async () => {
    const { subscribe, connections } = setUp()
    expect(await subscribe(aliceOnCodex, target, alice)).toEqual({
      expiresAt: new Date('2026-01-01T01:00:00Z'),
    })
    expect(await subscribe(aliceOnCodex, target, signedInFor(2))).toEqual({
      expiresAt: new Date('2026-01-01T02:00:00Z'),
    })
    vi.setSystemTime(now + 3600_000)
    expect(connections[0]!.authInfoNow()).toEqual(signedInFor(2))
  })

  it.each([
    ['期限切れの認証', target, signedInFor(0), 'expired'],
    ['始める位置', { ...target, cursor: 'x' }, signedInFor(2), 'Unsubscribe first'],
    ['古いものを飛ばす設定', { ...target, maxAgeMs: 1 }, signedInFor(2), 'Unsubscribe first'],
  ])('%sは断り、前の購読は前の認証のまま続く', async (_, params, authInfo, message) => {
    const { subscribe, connections, reportEnd } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    await expect(subscribe(aliceOnCodex, params, authInfo)).rejects.toThrow(message)
    expect(connections[0]!.authInfoNow()).toEqual(alice)
    expect(connections[0]!.cancel).not.toHaveBeenCalled()
    expect(reportEnd).not.toHaveBeenCalled()
  })
})

describe('購読の終わり', () => {
  type SetUp = ReturnType<typeof setUp>

  it.each<[string, (setUp: SetUp) => unknown, object]>([
    [
      '本人が解除した',
      ({ unsubscribe }) => unsubscribe(aliceOnCodex, target, alice),
      { reason: 'unsubscribed' },
    ],
    [
      'サーバーが終わらせた',
      ({ connections }) => connections[0]!.server.error(failure),
      { reason: 'terminated', error: failure },
    ],
    [
      '期限が切れた後にイベントが届いた',
      ({ connections }) => {
        vi.setSystemTime(now + 3600_000)
        connections[0]!.server.enqueue(eventOf('期限の後'))
      },
      { reason: 'expired' },
    ],
    [
      '期限が切れた後につなぎ直そうとした',
      ({ connections }) => {
        vi.setSystemTime(now + 3600_000)
        expect(connections[0]!.authInfoNow).toThrow('expired')
      },
      { reason: 'expired' },
    ],
  ])('%s: 接続を閉じて 1 回だけ伝え、また購読できる', async (_, end, cause) => {
    const app = setUp()
    await app.subscribe(aliceOnCodex, target, alice)
    await end(app)
    await vi.waitFor(() => expect(app.reportEnd.mock.calls).toEqual([[{ ...ended, ...cause }]]))
    expect(app.connections[0]!.cancel).toHaveBeenCalledTimes(1)
    expect(app.deliver).not.toHaveBeenCalled()
    expect(await app.unsubscribe(aliceOnCodex, target, alice)).toBe(false)

    await app.subscribe(aliceOnCodex, target, signedInFor(2))
    expect(app.connections).toHaveLength(2)
    expect(app.reportEnd).toHaveBeenCalledTimes(1)
  })

  it('始めている途中に解除を頼むと、始まってから解除する', async () => {
    const { subscribe, unsubscribe, connections, reportEnd } = setUp()
    const [, existed] = await Promise.all([
      subscribe(aliceOnCodex, target, alice),
      unsubscribe(aliceOnCodex, target, alice),
    ])
    expect(existed).toBe(true)
    expect(connections[0]!.cancel).toHaveBeenCalledTimes(1)
    expect(reportEnd).toHaveBeenCalledTimes(1)
  })

  it('接続を閉じるのに失敗しても、解除でき、onError に伝える', async () => {
    const { subscribe, unsubscribe, connections, onError } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    connections[0]!.cancel.mockRejectedValue(failure)
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(true)
    expect(onError.mock.calls).toEqual([[failure]])
  })

  it('始められなかった購読は、終わったとは伝えず、また頼める', async () => {
    const { subscribe, subscribePush, connections, reportEnd } = setUp()
    await expect(subscribe(aliceOnCodex, target, signedInFor(0))).rejects.toThrow('expired')
    subscribePush.mockRejectedValueOnce(failure)
    await expect(subscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    expect(reportEnd).not.toHaveBeenCalled()
    await subscribe(aliceOnCodex, target, alice)
    expect(connections).toHaveLength(1)
  })
})

describe('cursorStore: どこまで届いたかを覚える', () => {
  type SetUp = ReturnType<typeof setUp>
  const milk = { ...eventOf('牛乳'), cursor: '5' }

  it.each<[string, { cursor?: string | null }, string | null]>([
    ['何も言わなければ、覚えた位置', {}, '5'],
    ['位置を言えば、そこ', { cursor: '2' }, '2'],
    ['null なら、今', { cursor: null }, null],
  ])('どこから始めるか: %s', async (_, position, expected) => {
    const { subscribe, connections } = setUp({ cursorStore: createCursorStore('5') })
    await subscribe(aliceOnCodex, { ...target, ...position }, alice)
    expect(connections[0]!.params.cursor).toBe(expected)
  })

  it('覚える場所は購読ごとに違い、読むのも書くのも消すのも同じ場所', async () => {
    const cursorStore = createCursorStore()
    const { subscribe, unsubscribe } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    await unsubscribe(aliceOnCodex, target, alice)
    const [key] = cursorStore.get.mock.calls[0]!
    expect(cursorStore.put.mock.calls).toEqual([[key, '3']])
    expect(cursorStore.delete.mock.calls).toEqual([[key]])
    await subscribe(bobOnCodex, target, alice)
    expect(cursorStore.get.mock.lastCall![0]).not.toBe(key)
  })

  it.each<[string, (app: SetUp) => unknown, string | null]>([
    ['始まった位置を覚える', () => {}, '3'],
    ['イベントの位置を覚える', ({ connections }) => connections[0]!.server.enqueue(milk), '5'],
    [
      '位置のないイベントでは変えない',
      ({ connections }) => connections[0]!.server.enqueue({ ...milk, cursor: null }),
      '3',
    ],
    [
      '渡せなかったイベントの位置は覚えない',
      ({ connections, deliver }) => {
        deliver.mockRejectedValue(failure)
        connections[0]!.server.enqueue(milk)
      },
      '3',
    ],
    [
      '認証が切れて届けなかったイベントの位置は覚えず、続きから始められるようにする',
      ({ connections }) => {
        vi.setSystemTime(now + 3600_000)
        connections[0]!.server.enqueue(milk)
      },
      '3',
    ],
    [
      'サーバーが終わらせたら忘れる',
      ({ connections }) => connections[0]!.server.error(failure),
      null,
    ],
    ['解除したら忘れる', ({ unsubscribe }) => unsubscribe(aliceOnCodex, target, alice), null],
  ])('%s', async (_, happen, expected) => {
    const cursorStore = createCursorStore()
    const app = setUp({ cursorStore })
    await app.subscribe(aliceOnCodex, target, alice)
    await happen(app)
    await new Promise((resolve) => setTimeout(resolve))
    expect(cursorStore.current()).toBe(expected)
  })

  // イベントが長く来ないと、store の期限で消えていることがある。
  it('更新すると、位置を覚え直す', async () => {
    const cursorStore = createCursorStore()
    const { subscribe } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    await cursorStore.delete('')
    await subscribe(aliceOnCodex, target, alice)
    expect(cursorStore.current()).toBe('3')
  })

  it('イベントを渡している途中に解除しても、忘れたまま', async () => {
    const cursorStore = createCursorStore()
    const { subscribe, unsubscribe, connections, deliver } = setUp({ cursorStore })
    let finish!: () => void
    deliver.mockReturnValue(new Promise((resolve) => void (finish = resolve)))
    await subscribe(aliceOnCodex, target, alice)
    connections[0]!.server.enqueue(milk)
    await vi.waitFor(() => expect(deliver).toHaveBeenCalled())
    await unsubscribe(aliceOnCodex, target, alice)
    finish()
    await new Promise((resolve) => setTimeout(resolve))
    expect(cursorStore.current()).toBeNull()
  })

  it('再起動で消えた購読を解除しても、忘れる', async () => {
    const cursorStore = createCursorStore('5')
    const { unsubscribe } = setUp({ cursorStore })
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(false)
    expect(cursorStore.current()).toBeNull()
  })

  it.each<[string, (app: SetUp) => unknown]>([
    ['サーバーが終わらせた', ({ connections }) => connections[0]!.server.error(failure)],
    ['本人が解除した', ({ unsubscribe }) => unsubscribe(aliceOnCodex, target, alice)],
  ])('%sと伝えられた所から購読し直すと、今から始まる', async (_, end) => {
    const app = setUp({ cursorStore: createCursorStore() })
    const { subscribe, connections, reportEnd } = app
    reportEnd.mockImplementation(async () => void (await subscribe(aliceOnCodex, target, alice)))
    await subscribe(aliceOnCodex, target, alice)
    await end(app)
    await vi.waitFor(() => expect(connections).toHaveLength(2))
    expect(connections[1]!.params.cursor).toBeNull()
  })

  it('位置を読めなければ、取りこぼしたまま続けずに断る', async () => {
    const cursorStore = createCursorStore()
    cursorStore.get.mockRejectedValue(failure)
    const { subscribe, connections } = setUp({ cursorStore })
    await expect(subscribe(aliceOnCodex, target, alice)).rejects.toBe(failure)
    expect(connections).toEqual([])
  })

  it('位置を書けなくても、消せなくても、購読も解除もでき、onError に伝える', async () => {
    const cursorStore = createCursorStore()
    cursorStore.put.mockRejectedValue(failure)
    cursorStore.delete.mockRejectedValue(failure)
    const { subscribe, unsubscribe, connections, onError, reportEnd } = setUp({ cursorStore })
    await subscribe(aliceOnCodex, target, alice)
    expect(await unsubscribe(aliceOnCodex, target, alice)).toBe(true)
    expect(onError.mock.calls).toEqual([[failure], [failure]])
    expect(reportEnd).toHaveBeenCalledTimes(1)
    expect(connections[0]!.cancel).toHaveBeenCalledTimes(1)
  })
})

describe('今ある購読', () => {
  it('本人の購読だけを、いつ始まり、認証がいつまで続くかと一緒に答える', async () => {
    const { subscribe, unsubscribe, subscriptionsOf } = setUp()
    const viewed = { name: 'todo.viewed' }
    await subscribe(aliceOnCodex, target, alice)
    await subscribe(aliceOnCodex, viewed, undefined)
    await subscribe(bobOnCodex, target, alice)
    const createdAt = new Date(now)
    expect(await subscriptionsOf('alice', alice)).toEqual([
      {
        ...target,
        destination: 'codex',
        delivery: 'push',
        createdAt,
        expiresAt: new Date('2026-01-01T01:00:00Z'),
      },
      { ...viewed, destination: 'codex', delivery: 'push', createdAt, expiresAt: null },
    ])
    vi.setSystemTime(now + 60_000)
    await subscribe(aliceOnCodex, target, signedInFor(2)) // 更新しても、始まりは変わらない。
    await unsubscribe(aliceOnCodex, viewed, alice)
    expect(await subscriptionsOf('alice', alice)).toEqual([
      {
        ...target,
        destination: 'codex',
        delivery: 'push',
        createdAt,
        expiresAt: new Date('2026-01-01T02:00:00Z'),
      },
    ])
  })

  it('同じ人の同じ購読でも、届け先が違えば別々に答え、別々に解除する', async () => {
    const { subscribe, unsubscribe, subscriptionsOf, connections } = setUp()
    const aliceAnywhere = { principal: 'alice' }
    await subscribe(aliceOnCodex, target, alice)
    await subscribe(aliceAnywhere, target, alice)
    expect(connections).toHaveLength(2)
    expect(await subscriptionsOf('alice', alice)).toMatchObject([
      { ...target, destination: 'codex' },
      { ...target, destination: undefined },
    ])
    await unsubscribe(aliceOnCodex, target, alice)
    expect(await subscriptionsOf('alice', alice)).toMatchObject([
      { ...target, destination: undefined },
    ])
  })

  it('認証が切れた購読は、もう届かないので、答えに入れない', async () => {
    const { subscribe, subscriptionsOf } = setUp()
    await subscribe(aliceOnCodex, target, alice)
    vi.setSystemTime(now + 3600_000)
    expect(await subscriptionsOf('alice', alice)).toEqual([])
  })
})
