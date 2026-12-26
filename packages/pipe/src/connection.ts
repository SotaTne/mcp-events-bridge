import type { Client } from '@modelcontextprotocol/client'
import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

/** What an operation needs from a connected client. */
export interface ConnectedClient {
  readonly client: Client
  readonly events: EventsClientExtension
}

/** A connected client. Closing it more than once closes it once. */
export interface Connection extends ConnectedClient {
  close(): Promise<void>
}

/** Resolves with a connected client, or rejects having closed it. */
export type Connector = (signal?: AbortSignal) => Promise<Connection>

/**
 * Connects, lets the callback use the client and closes, whether or not it succeeds.
 * The callback's outcome wins: a close failure goes to onError.
 */
export async function withConnection<T>(
  connect: Connector,
  useClient: (connectedClient: ConnectedClient) => Promise<T>,
  onError: (error: Error) => void,
): Promise<T> {
  const connection = await connect()
  try {
    return await useClient(connection)
  } finally {
    await connection.close().catch(onError)
  }
}
