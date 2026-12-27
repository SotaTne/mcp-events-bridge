import {
  EventsExtension,
  InMemoryWebhookSubscriptionStore,
  type WebhookSendRequest,
} from '@modelcontextprotocol/server/ext/events'
import {
  createWebhookRouter,
  deriveWebhookSecrets,
  createWebhookSender,
  withVerifiedWebhook,
} from '@mcp-events-polyfill/tools'
import { z } from 'zod/v4'
import { createPipeFactory } from './client'

export const target = { name: 'todo.created' }
export const urlOf = (owner: string) => `https://${owner}.pipe.invalid/hooks`

/** One server where every user has a callback URL of their own, all received in process. */
export function createOwnersApp() {
  const secrets = deriveWebhookSecrets('a-master-secret-of-32-characters')
  /** Which user's URL took which user's event, as "url owner < event owner". */
  const received: string[] = []
  const sent: WebhookSendRequest[] = []

  const receive = (request: Request, owner: string) =>
    withVerifiedWebhook(request, secrets.forRequest(request), (verified) => {
      if (verified.kind === 'event')
        received.push(`${owner} < ${String(verified.event.data.owner)}`)
    })
  const router = createWebhookRouter()
  router.attach(':owner.pipe.invalid', (request, { params }) => receive(request, params.owner!))

  const send = createWebhookSender({ router })
  const events = new EventsExtension({
    getPrincipal: (ctx) => ctx.http?.authInfo?.clientId ?? null,
    webhookSender(request) {
      sent.push(request)
      return send(request)
    },
    webhookStore: new InMemoryWebhookSubscriptionStore(),
    webhookTtlMs: 600_000,
    webhookRetryDelaysMs: [],
  })
  const todo = events.registerEvent(target.name, {
    emitOnly: true,
    replay: false,
    payloadSchema: z.object({ owner: z.string() }),
    match: (ctx, event) => ctx.principal === event.data.owner,
  })

  const createPipe = createPipeFactory(events)
  return {
    secrets,
    received,
    sent,
    receive,
    pipeOf: (user: string) => createPipe({ clientId: user, token: 'test', scopes: [] }),
    /** Something happens to each user, and every delivery it causes is made. */
    async emitForEach(...owners: string[]) {
      for (const owner of owners) await todo.emit({ data: { owner } })
      await events.settled()
    },
  }
}
