import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import type { Session } from '../connection'
import type { PendingSecrets } from './secret-store'
import { unsubscribeWebhook, webhook, WebhookBindError } from './subscription'

const url = 'https://receiver.example/hooks'
const target = { name: 'issue.opened', arguments: { repo: 'acme' } }
// The event type declares repo as a header, so each request carries Mcp-Param-Repo.
const headers = { 'Mcp-Param-Repo': 'acme' }
const grant = { id: 'sub-1', cursor: 'c0', refreshBefore: '2026-01-01T00:00:00Z' }

function setup(server: (request: unknown) => Promise<unknown> = async () => grant) {
  const log: string[] = []
  const secrets = {
    prepare: vi.fn((secret: string) => void log.push(`prepare ${secret}`)),
    bind: vi.fn(
      (id: string, secret: string, refreshBefore: string | null) =>
        void log.push(`bind ${id} ${secret} until ${refreshBefore}`),
    ),
    discard: vi.fn((secret: string) => void log.push(`discard ${secret}`)),
  } satisfies PendingSecrets
  const request = vi.fn(
    async (params: { params: unknown }, _schema: unknown, _options: unknown) => {
      log.push('request')
      return server(params)
    },
  )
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
  // The secret webhook() generated, read from what it prepared.
  const secret = () => secrets.prepare.mock.calls[0]![0]
  return { session, secrets, request, log, secret }
}

it('prepares a fresh key, subscribes with it and binds it to the grant', async () => {
  const { session, secrets, request, log, secret } = setup()

  await expect(webhook(session, target, { url, secrets })).resolves.toEqual(grant)

  expect(secret()).toMatch(/^whsec_/)
  expect(log).toEqual([
    `prepare ${secret()}`,
    'request',
    `bind sub-1 ${secret()} until ${grant.refreshBefore}`,
  ])
  expect(request).toHaveBeenCalledWith(
    {
      method: 'events/subscribe',
      params: { ...target, cursor: null, delivery: { mode: 'webhook', url, secret: secret() } },
    },
    expect.anything(),
    { headers },
  )
})

it('resumes from the given cursor', async () => {
  const { session, secrets, request } = setup()
  await webhook(session, { ...target, cursor: 'c9' }, { url, secrets })
  expect(request.mock.calls[0]![0].params).toMatchObject({ cursor: 'c9' })
})

it('discards the key and passes the error on when the server refuses', async () => {
  const refused = new Error('refused')
  const { session, secrets, log, secret } = setup(async () => Promise.reject(refused))

  await expect(webhook(session, target, { url, secrets })).rejects.toBe(refused)
  expect(log).toEqual([`prepare ${secret()}`, 'request', `discard ${secret()}`])
})

it('names the granted subscription when its key cannot be stored', async () => {
  const { session, secrets, log, secret } = setup()
  const failure = new Error('storage down')
  secrets.bind.mockImplementationOnce(() => {
    throw failure
  })

  const error = await webhook(session, target, { url, secrets }).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(WebhookBindError)
  expect(error).toMatchObject({ subscriptionId: 'sub-1', cause: failure })
  expect(log).toEqual([`prepare ${secret()}`, 'request', `discard ${secret()}`])
})

it('reports both errors when discarding the key also fails', async () => {
  const refused = new Error('refused')
  const cleanup = new Error('storage down')
  const { session, secrets } = setup(async () => Promise.reject(refused))
  secrets.discard.mockImplementationOnce(() => {
    throw cleanup
  })

  const error = await webhook(session, target, { url, secrets }).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(AggregateError)
  expect((error as AggregateError).errors).toEqual([refused, cleanup])
})

it('unsubscribes by event type, arguments and url', async () => {
  const { session, request } = setup(async () => ({}))

  await unsubscribeWebhook(session, target, url)

  expect(request).toHaveBeenCalledWith(
    { method: 'events/unsubscribe', params: { ...target, delivery: { url } } },
    expect.anything(),
    { headers },
  )
})
