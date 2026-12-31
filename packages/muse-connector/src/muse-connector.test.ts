import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bytes } from './bytes'
import { createFakeMuse, type FakeMuseOptions } from './fake-muse.testing'
import { createMuseConnector, refreshMusePairing } from './index'

const pairing = {
  nodeId: 'node-1',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  sdkToken: 'sdk-1',
}
const message = { text: 'todo.created が起きた', id: 'evt_1' }

/** 偽の Muse を、本物の代わりにつなぐ。Node の WebSocket と同じ順番で出来事を知らせる。 */
function startMuse(options?: FakeMuseOptions) {
  const muse = createFakeMuse(options)
  const sockets: FakeSocket[] = []
  class FakeSocket extends EventTarget {
    binaryType = 'blob'
    isOpen = false
    #take?: (message: Bytes) => Promise<void>

    constructor(url: string, { headers }: { headers: Record<string, string> }) {
      super()
      sockets.push(this)
      queueMicrotask(() => {
        if (muse.refusal(url, headers.Authorization ?? null)) {
          this.dispatchEvent(new Event('error'))
          return this.close()
        }
        this.isOpen = true
        this.#take = muse.connect({
          send: ({ buffer: data }) => {
            if (!this.isOpen) return
            const received = this.binaryType === 'arraybuffer' ? data : new Blob([data])
            this.dispatchEvent(new MessageEvent('message', { data: received }))
          },
          close: () => this.close(),
        })
        this.dispatchEvent(new Event('open'))
      })
    }
    send(sent: Bytes) {
      void this.#take!(sent)
    }
    close() {
      this.isOpen = false
      this.dispatchEvent(new Event('close'))
    }
  }
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => muse.api(new Request(url, init)))
  return { muse, sockets }
}

/** 開きもせず、閉じもしない。 */
class SilentSocket extends EventTarget {
  close() {}
}

const untilAborted = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason))
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('通知を送ると', () => {
  it('いつも使っている Muse に、登録した機器からのメッセージとして届き、接続を閉じる', async () => {
    const { muse, sockets } = startMuse()
    const connector = createMuseConnector(pairing)
    expect(muse.connections).toBe(0)
    await connector.sendMessage(message)
    await connector.sendMessage({ ...message, text: '2 件目' })
    expect(muse.told).toMatchObject([
      { message: message.text, device_id: 'node-1' },
      { message: '2 件目', device_id: 'node-1' },
    ])
    expect(sockets.map(({ isOpen }) => isOpen)).toEqual([false, false])
  })

  it('いつも使うものが決まっていなければ最初の Muse に、ID がなければ URL からわかる ID で送る', async () => {
    const vm = { vm_auth_token: 'vm-token', vm_url: 'wss://vm-1.example/' }
    startMuse({ vms: [vm, { ...vm, vm_url: 'wss://vm-2.example/' }] })
    const open = vi.fn<(url: string) => never>(() => {
      throw new Error('stop')
    })
    vi.stubGlobal('WebSocket', function (url: string) {
      return open(url)
    })
    await expect(createMuseConnector(pairing).sendMessage(message)).rejects.toThrow()
    expect(new URL(open.mock.calls[0]![0]).searchParams.get('vm_id')).toBe('vm-1')
  })
})

it('Muse が眠っていれば、起こすように頼み、送れなかったと伝える。次は届く', async () => {
  const { muse } = startMuse({ asleep: true })
  const connector = createMuseConnector(pairing)
  await expect(connector.sendMessage(message)).rejects.toThrow('asked to wake up')
  expect([muse.wakeups, muse.told]).toEqual([['vm 1'], []])
  await connector.sendMessage(message)
  expect(muse.told).toHaveLength(1)
})

describe('届いたとわからなければ、送れたことにしない', () => {
  it.each<[string, FakeMuseOptions, string]>([
    ['機器の登録を断られた', { registration: { ok: false } }, 'this device'],
    ['機器の登録がエラーになった', { registration: { error: { code: 1 } } }, 'this device'],
    ['メッセージを断られた', { chatStatus: 500 }, 'HTTP 500'],
    ['受け取ったという返事が空だった', { chatAnswer: '' }, 'acknowledge'],
    ['受け取ったという返事が違う形だった', { chatAnswer: '"ok"' }, 'acknowledge'],
    ['途中でやめられた', { resets: true }, 'busy'],
    ['途中で切られた', { hangsUp: true }, 'closed'],
    ['使える Muse がない', { vms: [] }, 'no Muse'],
    ['Muse の API が落ちている', { apiStatus: 500 }, 'HTTP 500'],
  ])('%s', async (_, options, reason) => {
    const { sockets } = startMuse(options)
    await expect(createMuseConnector(pairing).sendMessage(message)).rejects.toThrow(reason)
    expect(sockets.some(({ isOpen }) => isOpen)).toBe(false)
  })

  it('返事がないまま時間が過ぎた', async () => {
    const { sockets } = startMuse({ silent: true })
    const timeout = AbortSignal.timeout
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(100))
    await expect(createMuseConnector(pairing).sendMessage(message)).rejects.toThrow('timeout')
    expect(sockets.some(({ isOpen }) => isOpen)).toBe(false)
  })

  it.each(['Node.js', 'Workers'])('つながらないまま時間が過ぎた: %s', async (runtime) => {
    const { muse } = startMuse()
    const timeout = AbortSignal.timeout
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(100))
    if (runtime === 'Node.js') vi.stubGlobal('WebSocket', SilentSocket)
    else {
      const callApi = fetch
      vi.stubGlobal('WebSocketPair', class {})
      vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
        url.includes('/v1/noise') ? untilAborted(init.signal) : callApi(url, init),
      )
    }
    // 起こすように頼むのも、時間切れになってはいけない。
    await expect(createMuseConnector(pairing).sendMessage(message)).rejects.toThrow('wake up')
    expect(muse.wakeups).toEqual(['vm 1'])
  })

  it('アクセス用の鍵が切れていれば、更新するように伝え、鍵は書かない', async () => {
    startMuse()
    const sent = createMuseConnector({ ...pairing, accessToken: 'old' }).sendMessage(message)
    await expect(sent).rejects.toThrow(/refreshMusePairing/)
    await expect(sent).rejects.not.toThrow(/old/)
  })
})

describe('鍵を更新すると', () => {
  it.each(['refresh-1', 'hatch_refresh:refresh-1'])(
    '新しい鍵の一式が返り、渡したものは変わらない: %s',
    async (refreshToken) => {
      startMuse()
      const old = Object.freeze({ ...pairing, refreshToken })
      expect(await refreshMusePairing(old)).toEqual({
        nodeId: 'node-1',
        accessToken: 'access-2',
        refreshToken: 'hatch_refresh:refresh-2',
        sdkToken: 'sdk-1',
      })
    },
  )

  it('Muse が受け付けなければ、ペアリングをやり直すように伝える', async () => {
    startMuse()
    const refreshed = refreshMusePairing({ ...pairing, refreshToken: 'old' })
    await expect(refreshed).rejects.toThrow(/Pair .* again/)
  })

  it.each([{}, { access_token: 'access-2' }, { access_token: 'a', refresh_token: '' }])(
    '鍵がそろっていない返事を、新しい鍵として返さない: %j',
    async (refreshed) => {
      startMuse({ refreshed })
      await expect(refreshMusePairing(pairing)).rejects.toThrow('without')
    },
  )
})
