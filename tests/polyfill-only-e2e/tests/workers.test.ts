import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

// Vitest の中ではなく、Workers だけで動かす。Vitest は Node の機能を使えるようにするので、
// 本来の Workers では動かないコードまで通ってしまう。
let workers: Miniflare
const names = ['first', 'second']
const target = { name: 'todo.created', arguments: { project: '仕事' } }

beforeAll(async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../app/worker.ts', import.meta.url))],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    conditions: ['workerd', 'worker', 'browser'],
  })
  const contents = outputFiles[0]!.text
  workers = new Miniflare({
    workers: names.map((name) => ({
      config: {
        name,
        compatibilityDate: '2026-07-01',
        manifest: {
          mainModule: 'worker.js',
          modulesRoot: '/',
          modules: { 'worker.js': { type: 'esm', contents } },
        },
        exports: { PushServer: { type: 'durable-object', storage: 'sqlite' } },
        env: {
          KV: { type: 'kv', id: 'shared' },
          // Every Worker sends a user to the same one, as the README says to.
          PUSH: { type: 'durable-object', worker: 'first', exportName: 'PushServer' },
        },
      },
    })),
  })
  await workers.ready
})
afterAll(() => workers?.dispose())

/** Asks one of the Workers to do something. See `answer` in the app. */
async function ask(name: string, mode: 'push' | 'webhook', path: string) {
  const worker = await workers.getWorker(name)
  const response = await worker.fetch(`http://${mode}/${path}`)
  const text = await response.text()
  if (!response.ok) throw new Error(text)
  return JSON.parse(text)
}

it('webhook は、購読した Worker とは別の Worker に届いても読め、解除すると止まる', async () => {
  const first = (path: string) => ask('first', 'webhook', path)
  const second = (path: string) => ask('second', 'webhook', path)

  await first('subscribe')
  expect(await second('status')).toMatchObject({ subscriptions: [target] })
  await second('create?title=牛乳')
  const [id] = await second('notified')
  expect(await first(`read?id=${id}`)).toMatchObject({ data: { title: '牛乳' } })
  expect(await first('notified')).toEqual([])

  await second('unsubscribe')
  expect(await first('status')).toMatchObject({ subscriptions: [] })
  await first('create?title=解除した後')
  expect(await first('notified')).toEqual([])
})

it('push は、Durable Object の中で購読して読め、解除すると止まる', async () => {
  const server = (path: string) => ask('first', 'push', path)
  const titles = async () => {
    const ids: string[] = await server('notified')
    const events = await Promise.all(ids.map((id) => server(`read?id=${id}`)))
    return events.map(({ data }) => data.title)
  }

  await server('subscribe')
  expect(await server('status')).toMatchObject({ subscriptions: [target] })
  await server('create?title=牛乳')
  await vi.waitFor(async () => expect(await titles()).toEqual(['牛乳']))

  await server('unsubscribe')
  expect(await server('status')).toMatchObject({ subscriptions: [] })
  await server('create?title=解除した後')
  // 購読し直した後のものが届けば、解除した後のものは、もう届かない。
  await server('subscribe')
  await server('create?title=卵')
  await vi.waitFor(async () => expect(await titles()).toEqual(['牛乳', '卵']))
  await server('unsubscribe')
})

it.each(['push', 'webhook'] as const)(
  '%s は、2 台の Worker と 2 つの会話で購読しても、どちらの Worker からも全部見つけて閉じられる',
  async (mode) => {
    const first = (path: string) => ask('first', mode, path)
    const second = (path: string) => ask('second', mode, path)
    const close = (found: object) =>
      second(`close?found=${encodeURIComponent(JSON.stringify(found))}`)
    /** The conversations the first Worker has told so far. */
    const told = async () => (await first('told')).filter((thread: string | null) => thread)
    const a = { ...target, destination: 'a', delivery: mode }
    const b = { ...target, destination: 'b', delivery: mode }

    await first('subscribe?thread=a')
    await second('subscribe?thread=b')
    for (const worker of [first, second]) {
      const { subscriptions } = await worker('status?thread=b')
      expect(subscriptions).toHaveLength(2)
      expect(subscriptions).toMatchObject(
        expect.arrayContaining([a, b].map((it) => expect.objectContaining(it))),
      )
    }
    await first('create?title=牛乳')
    await vi.waitFor(async () => expect((await told()).toSorted()).toEqual(['a', 'b']))

    // 1 台目の会話 a で始めたものを、2 台目から閉じる。
    const { subscriptions } = await second('status')
    await close(
      subscriptions.find(({ destination }: { destination: string }) => destination === 'a'),
    )
    expect(await first('status')).toMatchObject({ subscriptions: [b] })
    await first('create?title=パン')
    await first('create?title=卵')
    await vi.waitFor(async () => expect((await told()).slice(2)).toEqual(['b', 'b']))

    for (const found of (await second('status')).subscriptions) await close(found)
    expect(await first('status')).toMatchObject({ subscriptions: [] })
    await first('create?title=解除した後')
    expect(await told()).toHaveLength(4)
  },
)
