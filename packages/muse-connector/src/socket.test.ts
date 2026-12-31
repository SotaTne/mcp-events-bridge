import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createMuseConnector } from './index'

// 接続の開き方は Node.js と Workers で違う。ここでは WebSocket も HTTP も本物を使い、偽物は Muse だけにする。
const pairing = {
  nodeId: 'node-1',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  sdkToken: 'sdk-1',
}

const fakeMuseWorker = `
  import { createFakeMuse } from './fake-muse.testing'
  const muse = createFakeMuse({ asleep: true })
  export default {
    fetch(request) {
      const { pathname, search } = new URL(request.url)
      if (pathname === '/told') return Response.json(muse.told.map(({ message }) => message))
      if (pathname !== '/v1/noise') return muse.api(request)
      const url = 'https://hatch.metaaivm.com' + pathname + search
      const status = muse.refusal(url, request.headers.get('Authorization'))
      if (status) return new Response('', { status })
      const { 0: client, 1: server } = new WebSocketPair()
      server.binaryType = 'arraybuffer'
      const take = muse.connect({
        send: (message) => server.send(message),
        close: () => server.close(),
      })
      server.addEventListener('message', ({ data }) => take(new Uint8Array(data)))
      server.accept()
      return new Response(null, { status: 101, webSocket: client })
    },
  }`

const appWorker = `
  import { createMuseConnector } from './index'
  export default {
    async fetch(request) {
      const connector = createMuseConnector(${JSON.stringify(pairing)})
      try {
        await connector.sendMessage({ text: await request.text(), id: 'evt_1' })
        return new Response('sent')
      } catch (error) {
        return new Response(error.message)
      }
    },
  }`

async function bundle(contents: string): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: new URL('.', import.meta.url).pathname },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
  })
  return outputFiles[0]!.text
}

let workers: Miniflare
beforeAll(async () => {
  const codes = { muse: await bundle(fakeMuseWorker), app: await bundle(appWorker) }
  workers = new Miniflare({
    workers: Object.entries(codes).map(([name, contents]) => ({
      config: {
        name,
        compatibilityDate: '2026-07-01',
        manifest: {
          mainModule: 'worker.js',
          modulesRoot: '/',
          modules: { 'worker.js': { type: 'esm' as const, contents } },
        },
      },
      dev: { outboundService: { type: 'worker' as const, worker: 'muse' } },
    })),
  })
  await workers.ready
})
afterAll(() => workers?.dispose())
afterEach(() => vi.unstubAllGlobals())

it('Workers でも Node.js でも、眠っていれば起こし、次は届く', async () => {
  const muse = await workers.getWorker('muse')
  const app = await workers.getWorker('app')
  const told = async () => (await muse.fetch('http://muse/told')).json()
  const sendOnWorkers = async (body: string) =>
    (await app.fetch('http://app/', { method: 'POST', body })).text()

  expect(await sendOnWorkers('眠っている間')).toContain('asked to wake up')
  expect(await sendOnWorkers('Workers から')).toBe('sent')
  expect(await told()).toEqual(['Workers から'])

  // Node.js からは、行き先だけを偽の Muse に変える。
  const { host } = await workers.ready
  const toFake = (url: string) => {
    const { pathname, search } = new URL(url)
    return `//${host}${pathname}${search}`
  }
  const { fetch, WebSocket } = globalThis
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => fetch(`http:${toFake(url)}`, init))
  vi.stubGlobal(
    'WebSocket',
    class extends WebSocket {
      constructor(url: string, options: string) {
        super(`ws:${toFake(url)}`, options)
      }
    },
  )
  await createMuseConnector(pairing).sendMessage({ text: 'Node.js から', id: 'evt_2' })
  expect(await told()).toEqual(['Workers から', 'Node.js から'])
})
