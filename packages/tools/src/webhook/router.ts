/** What the router matched in the host: named `:labels`, and `*` as "0", lowercased. */
export interface WebhookHostMatch {
  readonly params: Readonly<Record<string, string>>
}

/** Takes a webhook POST and answers it, as an HTTP route would. */
export type WebhookReceiver = (request: Request, hostMatch: WebhookHostMatch) => Promise<Response>

/** The receiver a URL reaches, with what its pattern captured. */
export interface WebhookReceiverMatch extends WebhookHostMatch {
  readonly receiver: WebhookReceiver
}

/**
 * Stands in for the network between the server's webhook sender and in-process receivers.
 * It routes by host only. Verifying signatures and answering challenges stays with the receiver.
 */
export interface WebhookRouter {
  /**
   * Routes POSTs whose host matches the URLPattern hostname to the receiver, and returns a
   * function that detaches it. `*.pipe.invalid` matches every subdomain, `:id.pipe.invalid`
   * one label. The first attached match wins.
   *
   * @throws {Error} when the same hostname pattern already has a receiver.
   */
  attach(hostname: string, receiver: WebhookReceiver): () => void
  /** The first attached receiver whose hostname pattern matches the URL, if any. */
  route(url: string): WebhookReceiverMatch | undefined
}

interface AttachedReceiver {
  readonly pattern: URLPattern
  readonly receiver: WebhookReceiver
}

export function createWebhookRouter(): WebhookRouter {
  const attachedReceivers: AttachedReceiver[] = []

  return {
    attach(hostname, receiver) {
      const pattern = new URLPattern({ hostname })
      if (attachedReceivers.some((attached) => attached.pattern.hostname === pattern.hostname)) {
        throw new Error(`${hostname} already has a webhook receiver`)
      }
      const attached = { pattern, receiver }
      attachedReceivers.push(attached)
      return () => {
        const index = attachedReceivers.indexOf(attached)
        if (index !== -1) attachedReceivers.splice(index, 1)
      }
    },
    route(url) {
      for (const { pattern, receiver } of attachedReceivers) {
        const match = pattern.exec(url)
        if (match) return { receiver, params: capturedParams(match.hostname.groups) }
      }
      return undefined
    },
  }
}

function capturedParams(groups: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(groups).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
}
