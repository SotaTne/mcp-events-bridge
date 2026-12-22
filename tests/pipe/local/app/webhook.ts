import { localFactory } from './client'
import {
  EventsExtension,
  type WebhookSendRequest,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import {
  verifyWebhookRequest,
  type VerifiedWebhookRequest,
} from '@modelcontextprotocol/client/ext/events'
import { createMemoryWebhookSecrets } from '@mcp-events-bridge/pipe'
import { createWebhookInbox, createWebhookSender } from '@mcp-events-bridge/tools'

export const url = 'https://pipe.invalid/hooks'
export const target = { name: 'todo.created', arguments: { project: '仕事' } }
export const auth = (id: string) => ({ clientId: 'muse', token: 'test', scopes: [], extra: { id } })

export function createWebhookApp() {
  const secrets = createMemoryWebhookSecrets()
  const accepted: VerifiedWebhookRequest[] = []
  async function receive(request: Request) {
    const verifyResult = await verifyWebhookRequest(request, secrets)
    if ('response' in verifyResult) return verifyResult.response
    accepted.push(verifyResult)
    return new Response(null, { status: 204 })
  }
  const inbox = createWebhookInbox()
  inbox.attach(new URL(url).hostname, receive)
  const send = createWebhookSender({ inbox })
  const requests: WebhookSendRequest[] = []
  function sender(request: WebhookSendRequest) {
    requests.push(request)
    return send(request)
  }
  const store = new InMemoryWebhookSubscriptionStore()
  function worker() {
    const events = new EventsExtension({
      webhookSender: sender,
      webhookTtlMs: 600000,
      webhookStore: store,
      webhookRetryDelaysMs: [],
      getPrincipal: (ctx) => {
        const id = ctx.http?.authInfo?.extra?.id
        return typeof id === 'string' ? id : null
      },
    })
    const todo = events.registerEvent(target.name, {
      emitOnly: true,
      replay: false,
      inputSchema: z.object({ project: z.string().meta({ 'x-mcp-header': 'Project' }) }),
      payloadSchema: z.object({ owner: z.string() }),
      match: (ctx, e) => ctx.principal === e.data.owner,
    })
    return { events, todo, pipe: localFactory(events) }
  }
  return { worker, secrets, accepted, requests, store, receive }
}
