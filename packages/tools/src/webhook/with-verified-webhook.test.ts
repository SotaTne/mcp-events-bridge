import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { expect, it, vi } from 'vitest'
import { signedWebhook } from './signed-webhook'
import { withVerifiedWebhook } from './with-verified-webhook'

// These tests read as usage: they go through the SDK's verification rather than
// mocking it, so a failure may come from there.

async function signedPost(...signed: Parameters<typeof signedWebhook>) {
  return new Request('https://receiver.example/hooks', {
    method: 'POST',
    ...(await signedWebhook(...signed)),
  })
}

const event = {
  eventId: 'e1',
  name: 'issue.opened',
  timestamp: '2026-01-01T00:00:00Z',
  data: { title: 'Bug' },
}

// sub-1 is a granted subscription. pending belongs to one still being requested.
const secret = generateWebhookSecret()
const pending = generateWebhookSecret()
const secrets = {
  forSubscription: (id: string) => (id === 'sub-1' ? [secret] : undefined),
  pending: () => [pending],
}

it('hands a verified event to receive and answers 204', async () => {
  const receive = vi.fn()
  const response = await withVerifiedWebhook(
    await signedPost(secret, 'sub-1', event),
    secrets,
    receive,
  )

  expect(response.status).toBe(204)
  expect(receive).toHaveBeenCalledExactlyOnceWith({
    kind: 'event',
    subscriptionId: 'sub-1',
    webhookId: 'msg_1',
    event,
  })
})

it('answers a verification challenge without calling receive', async () => {
  const receive = vi.fn()
  const challenge = { type: 'verification', challenge: 'c1' }
  const response = await withVerifiedWebhook(
    await signedPost(pending, 'sub-2', challenge),
    secrets,
    receive,
  )

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ challenge: 'c1' })
  expect(receive).not.toHaveBeenCalled()
})

it('refuses a request signed with another key without calling receive', async () => {
  const receive = vi.fn()
  const forged = await signedPost(generateWebhookSecret(), 'sub-1', event)
  const response = await withVerifiedWebhook(forged, secrets, receive)

  expect(response.status).toBe(401)
  expect(receive).not.toHaveBeenCalled()
})

it('fails when receive fails, so the server retries the POST', async () => {
  const failure = new Error('database down')
  const answer = withVerifiedWebhook(
    await signedPost(secret, 'sub-1', event),
    secrets,
    async () => {
      throw failure
    },
  )
  await expect(answer).rejects.toBe(failure)
})
