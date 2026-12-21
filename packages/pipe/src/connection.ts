import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

/** What an operation needs from a connected client. */
export interface Session {
  readonly client: Client
  readonly events: EventsClientExtension
}

/** A connected client. Closing it more than once closes it once. */
export interface Connection extends Session {
  close(): Promise<void>
}

/** Resolves with a connected client, or rejects having closed it. */
export type Connect = (signal?: AbortSignal) => Promise<Connection>

/** Connects, runs the operation and closes, whether or not it succeeds. */
export async function withConnection<T>(
  connect: Connect,
  operation: (session: Session) => Promise<T>,
): Promise<T> {
  const connection = await connect()
  try {
    return await operation(connection)
  } finally {
    await connection.close()
  }
}
