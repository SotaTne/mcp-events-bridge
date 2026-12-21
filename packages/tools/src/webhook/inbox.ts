/** Takes a webhook POST and answers it, as an HTTP route would. */
export type WebhookHandler = (request: Request) => Promise<Response>

/**
 * Stands in for the network between the server's webhook sender and in-process handlers.
 * It routes by host only. Verifying signatures and answering challenges stays with the handler.
 */
export interface WebhookInbox {
  /**
   * Routes POSTs for the host to the handler and returns a function that detaches it.
   * `*.example.invalid` matches every subdomain of example.invalid. An exact host wins.
   *
   * @throws {Error} when the host already has a handler.
   */
  attach(host: string, handler: WebhookHandler): () => void
  /** The handler attached for the URL's host, if any. */
  handlerFor(url: string): WebhookHandler | undefined
}

export function createWebhookInbox(): WebhookInbox {
  const handlers = new Map<string, WebhookHandler>()

  return {
    attach(host, handler) {
      const key = host.toLowerCase()
      if (handlers.has(key)) throw new Error(`${host} already has a webhook handler`)
      handlers.set(key, handler)
      return () => {
        if (handlers.get(key) === handler) handlers.delete(key)
      }
    },
    handlerFor(url) {
      const host = hostOf(url)
      if (host === undefined) return undefined
      const exact = handlers.get(host)
      if (exact) return exact
      for (let dot = host.indexOf('.'); dot !== -1; dot = host.indexOf('.', dot + 1)) {
        const wildcard = handlers.get(`*${host.slice(dot)}`)
        if (wildcard) return wildcard
      }
      return undefined
    },
  }
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}
