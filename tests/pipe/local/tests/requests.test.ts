import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, it, vi } from 'vitest'
import { createHeaderServer } from '../app/events'

const auth = { clientId: 'caller', token: 'test', scopes: [] }
const pollRequests = ['server/discover', 'events/list', 'events/poll']
const params = { name: 'tagged', arguments: { key: '仕事' } }

afterEach(() => {
  vi.restoreAllMocks()
})

function observe() {
  const send = vi.spyOn(StreamableHTTPClientTransport.prototype, 'send')
  const close = vi.spyOn(Client.prototype, 'close')
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected network'))
  const methods = () =>
    send.mock.calls
      .flatMap(([msg]) => (Array.isArray(msg) ? msg : [msg]))
      .flatMap((msg) => ('method' in msg ? [msg.method] : []))
  const createPipe = createHeaderServer()
  return { createPipe, pipe: createPipe(auth), methods, close, network }
}

it('check: プロトコルと、イベントの種類の数を返す', async () => {
  const { pipe } = observe()
  expect(await pipe.checkConnection()).toEqual({ protocolEra: 'modern', eventTypeCount: 2 })
})

it('check: 検出と一覧取得だけを実行する', async () => {
  const { pipe, methods } = observe()
  await pipe.checkConnection()
  expect(methods()).toEqual(['server/discover', 'events/list'])
})

it('check: 正常終了後に接続を閉じる', async () => {
  const { pipe, close } = observe()
  await pipe.checkConnection()
  expect(close).toHaveBeenCalledOnce()
})

it('poll: ヘッダー宣言がなくても一覧を確認してから取得する', async () => {
  const { pipe, methods } = observe()
  await pipe.poll({ name: 'plain' })
  expect(methods()).toEqual(pollRequests)
})

it('poll: 直前の一覧の結果を再利用しない', async () => {
  const { pipe, methods } = observe()
  await pipe.list({})
  await pipe.poll(params)
  expect(methods()).toEqual(['server/discover', 'events/list', ...pollRequests])
})

it('push: 中断済みなら接続を作らない', async () => {
  const { pipe, methods, close } = observe()
  await expect(pipe.subscribePush(params, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(methods()).toEqual([])
  expect(close).not.toHaveBeenCalled()
})

it('push: push ストリームだけを開く', async () => {
  const { pipe, methods } = observe()
  const stream = await pipe.subscribePush(params)
  try {
    expect(methods()).toEqual(['server/discover', 'events/list', 'events/stream'])
  } finally {
    await stream.cancel()
  }
})

it('cancel: 購読中のクライアントを解除時に一度だけ閉じる', async () => {
  const { pipe, close } = observe()
  const stream = await pipe.subscribePush(params)
  expect(close).not.toHaveBeenCalled()
  await stream.cancel()
  expect(close).toHaveBeenCalledOnce()
})

it.each(['check', 'push'])('%s: 外部ネットワークを使わない', async (operation) => {
  const { pipe, network } = observe()
  if (operation === 'check') await pipe.checkConnection()
  else await (await pipe.subscribePush(params)).cancel()
  expect(network).not.toHaveBeenCalled()
})
