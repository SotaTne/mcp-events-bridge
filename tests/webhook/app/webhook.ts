import { createPipeFactory } from './client'
import {
  EventsExtension,
  type WebhookSendRequest,
  InMemoryWebhookSubscriptionStore,
} from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'
import {
  createWebhookRouter,
  deriveWebhookSecrets,
  createWebhookSender,
  withVerifiedWebhook,
  type VerifiedWebhook,
} from '@mcp-events-polyfill/tools'

export const url = 'https://pipe.invalid/hooks'
const secrets = deriveWebhookSecrets('a-master-secret-of-32-characters')
export const destination = { url, secret: await secrets.forUrl(url) }
export const target = { name: 'todo.created', arguments: { project: '仕事' } }
export const auth = (id: string) => ({ clientId: 'muse', token: 'test', scopes: [], extra: { id } })

export function createWebhookApp() {
  const accepted: VerifiedWebhook[] = []
  const receive = (request: Request) =>
    withVerifiedWebhook(request, secrets.forRequest(request), (verified) => {
      accepted.push(verified)
    })
  const router = createWebhookRouter()
  router.attach(new URL(url).hostname, receive)
  const send = createWebhookSender({ router })
  const requests: WebhookSendRequest[] = []
  function sender(request: WebhookSendRequest) {
    requests.push(request)
    return send(request)
  }
  const store = new InMemoryWebhookSubscriptionStore()
  function createServer() {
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
    return { events, todo, pipe: createPipeFactory(events) }
  }
  return { createServer, accepted, requests, store, receive }
}
