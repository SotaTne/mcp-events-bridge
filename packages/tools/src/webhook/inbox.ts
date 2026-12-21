/** What the inbox matched in the host: named `:labels`, and `*` as "0", lowercased. */
export interface WebhookRoute {
  readonly params: Readonly<Record<string, string>>
}

/** Takes a webhook POST and answers it, as an HTTP route would. */
export type WebhookHandler = (request: Request, route: WebhookRoute) => Promise<Response>

/** The handler a URL reaches, with what its pattern captured. */
export interface WebhookMatch extends WebhookRoute {
  readonly handler: WebhookHandler
}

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
  route(url: string): WebhookMatch | undefined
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
    route(url) {
      for (const { pattern, handler } of routes) {
        const match = pattern.exec(url)
        if (match) return { handler, params: captured(match.hostname.groups) }
      }
      return undefined
    },
  }
}

function captured(groups: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(groups).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
}
