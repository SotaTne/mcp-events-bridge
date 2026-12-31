import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { Connector, Recipient } from '@mcp-events-polyfill/tools'
import { open } from 'lowdb'
import pRetry from 'p-retry'

/** Reaches the Muse of each member who has a pairing in the file. */
export function createMuseConnectors(file: string) {
  const db = open<Record<string, MusePairing>>(file, {})

  /** Muse sleeps when nobody uses it, and takes a while to wake up. */
  function createConnector({ principal }: Recipient): Connector {
    if (!db.data[principal]) {
      throw new Error(`There is no way to notify you. Add your Muse to ${file} first.`)
    }
    return {
      sendMessage: (message) =>
        pRetry(() => createMuseConnector(db.data[principal]!).sendMessage(message), {
          retries: 5,
          minTimeout: 30_000,
          factor: 1,
          onFailedAttempt: ({ error, retriesLeft }) =>
            console.error(`Could not notify ${principal}, ${retriesLeft} retries left`, error),
        }),
    }
  }

  /** The tokens change with every refresh, so the file always has the latest. */
  async function refresh(): Promise<void> {
    for (const [member, pairing] of Object.entries(db.data)) {
      try {
        const refreshed = await refreshMusePairing(pairing)
        db.update((pairings) => (pairings[member] = refreshed))
      } catch (error) {
        console.error(`Could not refresh the Muse pairing of ${member}`, error)
      }
    }
  }

  return { createConnector, refresh }
}
