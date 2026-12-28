import type { EventPipe } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { expect, it, vi } from 'vitest'
import { createWebhookSubscriber } from './webhook-subscriber'

/** Subscribes on a server that answers each request as told. */
function setUp(answer: (request: string) => Promise<void>) {
  const pipeOf = (authInfo: AuthInfo | undefined) =>
    ({
      async subscribeWebhook({ arguments: args }) {
        await answer(`${authInfo?.clientId}: ${args?.project} を購読`)
        return { id: '1', cursor: null, refreshBefore: null }
      },
      async unsubscribeWebhook({ arguments: args }) {
        await answer(`${authInfo?.clientId}: ${args?.project} を解除`)
        return {}
      },
    }) as Partial<EventPipe> as EventPipe
  const subscriber = createWebhookSubscriber({
    pipeOf,
    masterSecret: 'a-master-secret-of-32-characters',
    cursorStore: undefined,
    deliver: vi.fn(),
    reportGap: vi.fn(),
    reportEnd: vi.fn(),
    onError: vi.fn(),
  })
  const by =
    (operation: 'subscribe' | 'unsubscribe') =>
    (who: string, project: string): Promise<unknown> => {
      const target = { name: 'todo.created', arguments: { project } }
      return subscriber[operation](who, target, { clientId: who, token: who, scopes: [] })
    }
  return { subscribe: by('subscribe'), unsubscribe: by('unsubscribe') }
}

// サーバーは、1 人が同時に始める購読を 3 つまでしか受け付けない。
it('同じ人の購読と解除は、前の返事を待って、頼んだ順に頼む', async () => {
  const log: string[] = []
  const { subscribe, unsubscribe } = setUp(async (request) => {
    log.push(request)
    await new Promise((resolve) => setTimeout(resolve, 20))
    log.push('返事')
  })
  await Promise.all([
    subscribe('alice', '仕事'),
    subscribe('alice', '家事'),
    unsubscribe('alice', '仕事'),
  ])
  expect(log).toEqual([
    'alice: 仕事 を購読',
    '返事',
    'alice: 家事 を購読',
    '返事',
    'alice: 仕事 を解除',
    '返事',
  ])
})

it('返事が来ない人がいても、ほかの人は購読できる', async () => {
  const { subscribe } = setUp((request) =>
    request.startsWith('alice') ? new Promise(() => {}) : Promise.resolve(),
  )
  void subscribe('alice', '仕事')
  await subscribe('bob', '仕事')
})

it('1 つ断られても、次は購読できる', async () => {
  const { subscribe } = setUp(async (request) => {
    if (request.includes('仕事')) throw new Error('forbidden')
  })
  const refused = expect(subscribe('alice', '仕事')).rejects.toThrow('forbidden')
  await subscribe('alice', '家事')
  await refused
})
