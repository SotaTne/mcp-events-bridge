import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import { Client } from '@modelcontextprotocol/client'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { afterEach, expect, it, vi } from 'vitest'
import { createFetchConnector } from './fetch-connector'

const auth = { clientId: 'a', token: 'test', scopes: [] }
function testConnect(onError = vi.fn()) {
  const mcpHandler = createMcpHandler(() => new McpServer({ name: 'test', version: '1' }))
  return createFetchConnector((request) => mcpHandler.fetch(request), onError)
}
afterEach(() => {
  vi.restoreAllMocks()
})

it('keeps concurrent connections and their authenticated callers independent', async () => {
  const seen: string[] = []
  const events = new EventsExtension({
    // SDK 2.6 resolves the caller on list when computing webhook availability.
    webhookTtlMs: 60000,
    webhookSender: async () => ({ status: 204, body: '' }),
    getPrincipal(ctx) {
      const id = ctx.http?.authInfo?.clientId
      if (id) seen.push(id)
      return id ?? null
    },
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  const connect = (authInfo: typeof auth) =>
    createFetchConnector((request) => mcpHandler.fetch(request, { authInfo }), vi.fn())()
  const [a, b] = await Promise.all([connect(auth), connect({ ...auth, clientId: 'b' })])
  try {
    await b.events.list()
    await b.close()
    await a.events.list()
    expect(seen).toEqual(['b', 'a'])
  } finally {
    await Promise.all([a.close(), b.close()])
  }
})

it('ends a dropped push stream instead of retrying when reopening it gets a 401', async () => {
  const events = new EventsExtension()
  events.registerEvent('plain', {
    emitOnly: true,
    payloadSchema: fromJsonSchema({ type: 'object' }),
  })
  const mcpHandler = createMcpHandler(
    () => new McpServer({ name: 'test', version: '1' }, { extensions: [events] }),
  )
  const drop = new AbortController()
  const connection = await createFetchConnector(async (request) => {
    if (drop.signal.aborted) return new Response(null, { status: 401 })
    const response = await mcpHandler.fetch(request)
    const body = response.body?.pipeThrough(new TransformStream(), { signal: drop.signal })
    return new Response(body, response)
  }, vi.fn())()
  try {
    const stream = await connection.events.subscribe({ name: 'plain', delivery: 'push' })
    const next = stream[Symbol.asyncIterator]().next()
    drop.abort()
    await expect(next).rejects.toMatchObject({ name: 'UnauthorizedError' })
  } finally {
    await connection.close()
  }
})

it('closes the client once however often close is called', async () => {
  const closed = vi.spyOn(Client.prototype, 'close')
  const connection = await testConnect()()
  await Promise.all([connection.close(), connection.close()])
  expect(closed).toHaveBeenCalledOnce()
})

it('does not create a client when already aborted', async () => {
  const connected = vi.spyOn(Client.prototype, 'connect')
  const signal = AbortSignal.abort()
  await expect(testConnect()(signal)).rejects.toBe(signal.reason)
  expect(connected).not.toHaveBeenCalled()
})

it('closes at once when aborted while connecting, and reports a close failure once', async () => {
  const abortController = new AbortController()
  const failure = new Error('close')
  const onError = vi.fn()
  const closed = vi.spyOn(Client.prototype, 'close').mockRejectedValueOnce(failure)
  let finishConnecting!: () => void
  vi.spyOn(Client.prototype, 'connect').mockImplementationOnce(
    () => new Promise<void>((resolve) => (finishConnecting = resolve)),
  )
  const connecting = testConnect(onError)(abortController.signal)

  await vi.waitFor(() => expect(finishConnecting).toBeDefined())
  abortController.abort()
  expect(closed).toHaveBeenCalledOnce()
  finishConnecting()
  await expect(connecting).rejects.toBe(abortController.signal.reason)
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
})

it('closes when connecting fails and keeps the connect error over a close failure', async () => {
  const cause = new Error('connect')
  const failure = new Error('close')
  const onError = vi.fn()
  const closed = vi.spyOn(Client.prototype, 'close').mockRejectedValueOnce(failure)
  vi.spyOn(Client.prototype, 'connect').mockRejectedValueOnce(cause)

  await expect(testConnect(onError)()).rejects.toBe(cause)
  expect(closed).toHaveBeenCalledOnce()
  expect(onError).toHaveBeenCalledExactlyOnceWith(failure)
})

it('leaves the connection to the caller once connected', async () => {
  const abortController = new AbortController()
  const closed = vi.spyOn(Client.prototype, 'close')
  const connection = await testConnect()(abortController.signal)
  abortController.abort()
  expect(closed).not.toHaveBeenCalled()
  await connection.close()
})
