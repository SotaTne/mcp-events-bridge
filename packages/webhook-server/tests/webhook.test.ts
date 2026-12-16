import { Webhook } from 'standardwebhooks'
import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EventsExtension, WEBHOOK_SUBSCRIPTION_ID_HEADER } from '../src/index'
import type { WebhookSendRequest } from '../src/index'
import { serve } from './harness'

const HOOK = 'https://hooks.example.com/mcp'
const SECRET = `whsec_${btoa('x'.repeat(32))}`

describe('webhook delivery on a 2.5 McpServer', () => {
  it('verifies the endpoint, then POSTs emitted events signed per Standard Webhooks', async () => {
    const sent: WebhookSendRequest[] = []
    const events = new EventsExtension({
      webhookTtlMs: 60_000,
      getPrincipal: () => 'user-1',
      webhookSender: async (request) => {
        sent.push(request)
        const body = JSON.parse(request.body) as { type?: string; challenge?: string }
        return body.type === 'verification'
          ? { status: 200, body: JSON.stringify({ challenge: body.challenge }) }
          : { status: 200, body: '' }
      },
    })
    const todo = events.registerEvent('todo.created', {
      emitOnly: true,
      inputSchema: z.object({}),
      payloadSchema: z.object({ title: z.string() }),
    })

    const { reply } = await serve(events).rpc('events/subscribe', {
      name: 'todo.created',
      arguments: {},
      delivery: { mode: 'webhook', url: HOOK, secret: SECRET },
    })
    expect(reply.error).toBeUndefined()
    const subscriptionId = reply.result?.id

    await todo.emit({ data: { title: 'buy milk' } })
    await events.settled()

    const delivery = sent.find((request) => !JSON.parse(request.body).type)!
    expect(delivery.url).toBe(HOOK)
    expect(delivery.headers[WEBHOOK_SUBSCRIPTION_ID_HEADER]).toBe(subscriptionId)
    const verified = new Webhook(SECRET).verify(delivery.body, delivery.headers) as {
      name: string
      data: unknown
    }
    expect(verified).toMatchObject({ name: 'todo.created', data: { title: 'buy milk' } })
  })
})
