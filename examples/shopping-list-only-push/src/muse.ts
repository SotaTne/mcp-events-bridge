import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import {
  createMuseConnector,
  refreshMusePairing,
  type MusePairing,
} from '@mcp-events-polyfill/muse-connector'
import type { Connector, Recipient, UnsentMessage } from '@mcp-events-polyfill/tools'

const RETRY_MS = 30_000

/** Reaches the Muse of each member who has a pairing in the file. */
export function createMuseConnectors(file: string) {
  const pairings: Record<string, MusePairing> = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : {}

  function createConnector({ principal }: Recipient): Connector {
    const pairing = pairings[principal]
    if (!pairing) throw new Error(`There is no way to notify you. Add your Muse to ${file} first.`)
    return createMuseConnector(pairing)
  }

  /** Muse sleeps when nobody uses it, and takes a while to wake up. */
  function sendLater(error: Error, message: UnsentMessage, retriesLeft = 5): void {
    console.error(`Could not notify ${message.principal}, ${retriesLeft} retries left`, error)
    if (retriesLeft === 0) return
    setTimeout(async () => {
      try {
        await createConnector(message).sendMessage(message)
      } catch (again) {
        sendLater(again as Error, message, retriesLeft - 1)
      }
    }, RETRY_MS)
  }

  /** The tokens change with every refresh, so the file always has the latest. */
  async function refresh(): Promise<void> {
    for (const [member, pairing] of Object.entries(pairings)) {
      try {
        pairings[member] = await refreshMusePairing(pairing)
        writeFileSync(file, JSON.stringify(pairings))
      } catch (error) {
        console.error(`Could not refresh the Muse pairing of ${member}`, error)
      }
    }
  }

  return { createConnector, sendLater, refresh }
}
