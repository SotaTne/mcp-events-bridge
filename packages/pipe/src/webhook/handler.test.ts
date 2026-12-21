import {
  generateWebhookSecret,
  WEBHOOK_SUBSCRIPTION_ID_HEADER,
} from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { createWebhookHandler } from './handler'
import { createMemoryWebhookSecrets } from './secrets'

// These tests read as usage: they go through the SDK's verification and the
// memory store rather than mocking them, so a failure may come from either.

// Signs a POST the way an MCP server's webhook sender does (Standard Webhooks).
async function signedPost(secret: string, subscriptionId: string, body: object) {
  const id = 'msg_1'
  const timestamp = Math.floor(Date.now() / 1000)
  const text = JSON.stringify(body)
  const raw = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.codePointAt(0)!)
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${text}`),
  )
  return new Request('https://receiver.example/hooks', {
    method: 'POST',
    headers: {
      'webhook-id': id,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': `v1,${btoa(String.fromCodePoint(...new Uint8Array(mac)))}`,
      [WEBHOOK_SUBSCRIPTION_ID_HEADER]: subscriptionId,
    },
    body: text,
  })
}

const event = {
  eventId: 'e1',
  name: 'issue.opened',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title: 'Bug' },
}

it('answers the verification challenge for a key prepared before subscribing', async () => {
  const secrets = createMemoryWebhookSecrets()
  const consume = vi.fn()
  const handler = createWebhookHandler(secrets, consume)
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)

  const response = await handler(
    await signedPost(secret, 'sub-1', { type: 'verification', challenge: 'c1' }),
  )

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ challenge: 'c1' })
  expect(consume).not.toHaveBeenCalled()
})

it('passes a verified event to consume and answers 204', async () => {
  const secrets = createMemoryWebhookSecrets()
  const consume = vi.fn()
  const handler = createWebhookHandler(secrets, consume)
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)
  await secrets.bind('sub-1', secret)

  const response = await handler(await signedPost(secret, 'sub-1', event))

  expect(response.status).toBe(204)
  expect(consume).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ kind: 'event', subscriptionId: 'sub-1', event }),
  )
})

it('refuses a delivery signed with another key without consuming it', async () => {
  const secrets = createMemoryWebhookSecrets()
  const consume = vi.fn()
  const handler = createWebhookHandler(secrets, consume)
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)
  await secrets.bind('sub-1', secret)

  const response = await handler(await signedPost(generateWebhookSecret(), 'sub-1', event))

  expect(response.status).toBe(401)
  expect(consume).not.toHaveBeenCalled()
})

it('fails when consume fails, so the server retries the delivery', async () => {
  const secrets = createMemoryWebhookSecrets()
  const failure = new Error('database down')
  const handler = createWebhookHandler(secrets, async () => Promise.reject(failure))
  const secret = generateWebhookSecret()
  await secrets.prepare(secret)
  await secrets.bind('sub-1', secret)

  await expect(handler(await signedPost(secret, 'sub-1', event))).rejects.toBe(failure)
})
