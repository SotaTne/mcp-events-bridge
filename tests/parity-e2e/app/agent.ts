import type { AuthInfo } from '@modelcontextprotocol/server'

export interface TodoEvent {
  name: string
  eventId: string
  title: string
  _meta?: unknown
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
  /** Gets new credentials, in place of those that are about to end. */
  signInAgain(options?: AgentOptions): void
  /** Keeps the subscriptions beyond `webhookTtlMs`. */
  renew(): Promise<void>
  /** Everything received so far. */
  events(): Promise<TodoEvent[]>
  /** How often the agent, or the application for it, heard that events may have been missed. */
  missed(): number
  /** Why the subscription ended, once it has. */
  ended(): string | undefined
}

export interface AgentOptions {
  /** When the credentials end. Default: never. */
  expiresInMs?: number
}

export const authOf = (user: string, { expiresInMs }: AgentOptions = {}): AuthInfo => ({
  clientId: user,
  token: user,
  scopes: [],
  ...(expiresInMs !== undefined && { expiresAt: (Date.now() + expiresInMs) / 1000 }),
})
