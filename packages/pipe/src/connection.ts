import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

/** What an operation needs from a connected client. */
export interface Session {
  readonly client: Client
  readonly receiver: EventsClientExtension
}

/** A client that the caller connects and closes. */
export interface Connection extends Session {
  connect(): Promise<void>
  close(): Promise<void>
}

/** Connects, runs the operation and closes, whether or not it succeeds. */
export async function withConnection<T>(
  connection: Connection,
  operation: (session: Session) => Promise<T>,
): Promise<T> {
  try {
    await connection.connect()
    return await operation(connection)
  } finally {
    await connection.close()
  }
}
