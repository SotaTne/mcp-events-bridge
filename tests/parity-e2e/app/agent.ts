import type { AuthInfo } from '@modelcontextprotocol/server'

/** All that a client gets of an event, but for the cursor. */
export interface TodoEvent {
  name: string
  eventId: string
  timestamp: string
  data: Record<string, unknown>
  _meta?: Record<string, unknown>
}

export type SubscriptionTarget = {
  name: string
  arguments: { project: string }
}

export interface SubscribeOptions {
  project?: string
  cursor?: string
  maxAgeMs?: number
}

/** Someone who receives events, whichever way. */
export interface Agent {
  list(): Promise<{ name: string; delivery: string[] }[]>
  subscribe(name: string, options?: SubscribeOptions): Promise<void>
  unsubscribe(name: string): Promise<void>
  /** Gets new credentials, which end after `expiresInMs`. Those from connecting never end. */
  signInAgain(expiresInMs?: number): void
  /** Keeps the subscriptions beyond `webhookTtlMs`. */
  renew(): Promise<void>
  /** Everything received so far. */
  events(): Promise<TodoEvent[]>
  /** The subscriptions of which the agent, or the application for it, heard that events may have been missed. */
  gaps(): SubscriptionTarget[]
  /** Why the subscription ended, once it has. */
  ended(): string | undefined
}

export const authOf = (user: string, expiresInMs?: number): AuthInfo => ({
  clientId: user,
  token: user,
  scopes: [],
  ...(expiresInMs !== undefined && { expiresAt: (Date.now() + expiresInMs) / 1000 }),
})
