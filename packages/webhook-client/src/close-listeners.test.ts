import type { Client } from '@modelcontextprotocol/client'
import { describe, expect, it } from 'vitest'

import { installCloseListeners } from './close-listeners'

interface FakeClient {
  transport: object | undefined
  onclose?: () => void
  onerror?: (error: Error) => void
  connect(transport: object): Promise<void>
  _closeListeners?: Set<() => void>
}

// Just what installCloseListeners touches: a transport that is attached by connect.
function fakeClient(): FakeClient {
  const client: FakeClient = {
    transport: undefined,
    async connect(transport) {
      client.transport = transport
    },
  }
  return client
}

// Installs the set on `client` and adds a listener that records itself in `calls`.
function install(client: FakeClient, calls: string[]): void {
  installCloseListeners(client as unknown as Client)
  client._closeListeners!.add(() => calls.push('listener'))
}

describe('installCloseListeners', () => {
  it('runs the listeners, then an onclose set before it', () => {
    const client = fakeClient()
    const calls: string[] = []
    client.onclose = () => calls.push('application')
    install(client, calls)

    client.onclose()
    expect(calls).toEqual(['listener', 'application'])
  })

  it('keeps an onclose set after it, and runs the listeners before it', () => {
    const client = fakeClient()
    const calls: string[] = []
    install(client, calls)
    client.onclose = () => calls.push('application')

    client.onclose()
    expect(calls).toEqual(['listener', 'application'])
  })

  it('runs the listeners when a connect replaces an attached transport, not on the first connect', async () => {
    const client = fakeClient()
    const calls: string[] = []
    install(client, calls)

    await client.connect({})
    expect(calls).toEqual([])
    await client.connect({})
    expect(calls).toEqual(['listener'])
  })

  it('reports a listener that throws to onerror and still runs the others', () => {
    const client = fakeClient()
    const errors: Error[] = []
    client.onerror = (error) => errors.push(error)
    installCloseListeners(client as unknown as Client)
    const calls: string[] = []
    client._closeListeners!.add(() => {
      throw new Error('boom')
    })
    client._closeListeners!.add(() => calls.push('second'))

    client.onclose!()
    expect(errors.map((error) => error.message)).toEqual(['boom'])
    expect(calls).toEqual(['second'])
  })

  it('leaves a client that already has close listeners alone', () => {
    const client = fakeClient()
    const existing = new Set<() => void>()
    client._closeListeners = existing
    installCloseListeners(client as unknown as Client)
    expect(client._closeListeners).toBe(existing)
    expect(client.onclose).toBeUndefined()
  })
})
