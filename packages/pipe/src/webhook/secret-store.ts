import type { WebhookSecrets } from '@modelcontextprotocol/client/ext/events'

type Write = void | Promise<void>

/** Signing secrets for webhook subscriptions: written when subscribing, read when receiving. */
export interface WebhookSecretStore extends WebhookSecrets {
  prepare(secret: string): Write
  /** Atomically move the pending key to this ID, retaining the old key during rotation. */
  bind(id: string, secret: string): Write
  discard(secret: string): Write
  delete(id: string): Write
}

/** The part of the secret store that subscribing writes to. */
export type PendingSecrets = Pick<WebhookSecretStore, 'prepare' | 'bind' | 'discard'>
