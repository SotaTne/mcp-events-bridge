import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import type { ConnectedClient } from './connection'
import { subscribeWebhook, unsubscribeWebhook } from './webhook'

const url = 'https://receiver.example/hooks'
const secret = 'whsec_test'
const target = { name: 'issue.opened', arguments: { repo: 'acme' } }
// The event type declares repo as a header, so each request carries Mcp-Param-Repo.
const headers = { 'Mcp-Param-Repo': 'acme' }
const grant = { id: 'sub-1', cursor: 'c0', refreshBefore: '2026-01-01T00:00:00Z' }

function createFakeClient() {
  const request = vi.fn(async (_request: { params: unknown }, ..._rest: unknown[]) => grant)
  const list = vi.fn(async () => ({
    events: [
      {
        name: target.name,
        inputSchema: {
          type: 'object',
          properties: { repo: { type: 'string', 'x-mcp-header': 'Repo' } },
        },
      },
    ],
  }))
  const connectedClient = {
    client: { request } as unknown as Client,
    events: { list } as unknown as EventsClientExtension,
  } satisfies ConnectedClient
  return { connectedClient, request }
}

it('subscribes the url with the given secret and returns the grant', async () => {
  const { connectedClient, request } = createFakeClient()

  await expect(subscribeWebhook(connectedClient, target, { url, secret })).resolves.toEqual(grant)

  expect(request).toHaveBeenCalledExactlyOnceWith(
    {
      method: 'events/subscribe',
      params: { ...target, cursor: null, delivery: { mode: 'webhook', url, secret } },
    },
    expect.anything(),
    { headers },
  )
})

it('resumes from the given cursor', async () => {
  const { connectedClient, request } = createFakeClient()
  await subscribeWebhook(connectedClient, { ...target, cursor: 'c9' }, { url, secret })
  expect(request.mock.calls[0]![0].params).toMatchObject({ cursor: 'c9' })
})

it('unsubscribes by event type, arguments and url', async () => {
  const { connectedClient, request } = createFakeClient()

  await unsubscribeWebhook(connectedClient, target, url)

  expect(request).toHaveBeenCalledWith(
    { method: 'events/unsubscribe', params: { ...target, delivery: { url } } },
    expect.anything(),
    { headers },
  )
})
