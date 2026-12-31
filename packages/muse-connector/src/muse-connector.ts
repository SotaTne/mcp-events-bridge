// Built with reference to MuseKnock by Code-Hex (https://github.com/Code-Hex/MuseKnock), which
// showed that a Worker can connect to Muse for one message and close the connection again.
// No code is taken from it.

import type { Connector } from '@mcp-events-polyfill/tools'
import { findVm, wakeVm, type MusePairing } from './muse-account'
import { startLink } from './muse-link'
import { openSocket } from './socket'

const SEND_TIMEOUT_MS = 30_000

/**
 * Creates a connector that sends messages to the Muse of this pairing. Creating it connects to
 * nothing. Each message gets a connection of its own, so nothing has to stay running.
 *
 * It needs an access token that still works: see `refreshMusePairing`. When Muse is asleep, sending
 * rejects and Muse is asked to wake up, so sending again a little later may work.
 */
export function createMuseConnector(pairing: MusePairing): Connector {
  return {
    async sendMessage({ text }) {
      const signal = AbortSignal.timeout(SEND_TIMEOUT_MS)
      const socket = await connect(pairing, signal)
      try {
        const link = await startLink(socket)
        await link.register(pairing.nodeId)
        await link.sendChat(text, pairing.nodeId)
      } finally {
        socket.close()
      }
    },
  }
}

async function connect(pairing: MusePairing, signal: AbortSignal) {
  const vm = await findVm(pairing)
  const url = `wss://hatch.metaaivm.com/v1/noise?vm_id=${encodeURIComponent(vm.id)}`
  try {
    return await openSocket(url, vm.token, signal)
  } catch (cause) {
    await wakeVm(pairing, vm)
    throw new Error('Muse could not be reached, so it was asked to wake up. Nothing was sent', {
      cause,
    })
  }
}
