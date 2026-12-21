/** Takes a webhook POST and answers it, as an HTTP route would. */
export type WebhookHandler = (request: Request) => Promise<Response>

/**
 * Stands in for the network between the server's webhook sender and in-process handlers.
 * It routes by host only. Verifying signatures and answering challenges stays with the handler.
 */
export interface WebhookInbox {
  /**
   * Routes POSTs whose host matches the URLPattern hostname to the handler, and returns a
   * function that detaches it. `*.pipe.invalid` matches every subdomain, `:id.pipe.invalid`
   * one label. The first attached match wins.
   *
   * @throws {Error} when the same hostname pattern already has a handler.
   */
  attach(hostname: string, handler: WebhookHandler): () => void
  /** The first attached handler whose hostname pattern matches the URL, if any. */
  handlerFor(url: string): WebhookHandler | undefined
}

interface Route {
  readonly pattern: URLPattern
  readonly handler: WebhookHandler
}

export function createWebhookInbox(): WebhookInbox {
  const routes: Route[] = []

  return {
    attach(hostname, handler) {
      const pattern = new URLPattern({ hostname })
      if (routes.some((route) => route.pattern.hostname === pattern.hostname)) {
        throw new Error(`${hostname} already has a webhook handler`)
      }
      const route = { pattern, handler }
      routes.push(route)
      return () => {
        const index = routes.indexOf(route)
        if (index !== -1) routes.splice(index, 1)
      }
    },
    handlerFor(url) {
      return routes.find((route) => route.pattern.test(url))?.handler
    },
  }
}
