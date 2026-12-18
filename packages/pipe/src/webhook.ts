import { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

export type WebhookReceiver = ReturnType<typeof createWebhookReceiver>

export function createWebhookReceiver(baseUrl: string) {
  const base = new URL(baseUrl)
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
    throw new TypeError('Expected an HTTPS webhook base URL without credentials, query or fragment')
  const prefix = base.pathname.replace(/\/$/, '')
  const routes = new Map<string, ReturnType<EventsClientExtension['createWebhookHandler']>>()

  return {
    async handle(request: Request) {
      const handler = routes.get(new URL(request.url).pathname)
      return handler ? handler(request) : new Response(null, { status: 404 })
    },
    open() {
      const path = prefix + '/' + crypto.randomUUID()
      const receiver = new EventsClientExtension({ webhook: { url: base.origin + path } })
      // Verification can arrive before subscribe resolves.
      routes.set(path, receiver.createWebhookHandler())
      return { receiver, remove: () => routes.delete(path) }
    },
  }
}
