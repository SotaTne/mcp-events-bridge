import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import type { Session } from '../connection'
import { unsubscribeWebhook, webhook } from './subscription'

const url = 'https://receiver.example/hooks'
const secret = 'whsec_test'
const target = { name: 'issue.opened', arguments: { repo: 'acme' } }
// The event type declares repo as a header, so each request carries Mcp-Param-Repo.
const headers = { 'Mcp-Param-Repo': 'acme' }
const grant = { id: 'sub-1', cursor: 'c0', refreshBefore: '2026-01-01T00:00:00Z' }

function setup() {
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
  const session = {
    client: { request } as unknown as Client,
    events: { list } as unknown as EventsClientExtension,
  } satisfies Session
  return { session, request }
}

it('subscribes the url with the given secret and returns the grant', async () => {
  const { session, request } = setup()

  await expect(webhook(session, target, { url, secret })).resolves.toEqual(grant)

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
  const { session, request } = setup()
  await webhook(session, { ...target, cursor: 'c9' }, { url, secret })
  expect(request.mock.calls[0]![0].params).toMatchObject({ cursor: 'c9' })
})

it('unsubscribes by event type, arguments and url', async () => {
  const { session, request } = setup()

  await unsubscribeWebhook(session, target, url)

  expect(request).toHaveBeenCalledWith(
    { method: 'events/unsubscribe', params: { ...target, delivery: { url } } },
    expect.anything(),
    { headers },
  )
})
