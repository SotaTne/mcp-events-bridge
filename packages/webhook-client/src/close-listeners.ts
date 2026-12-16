import type { Client } from '@modelcontextprotocol/client'

// The official events code registers `clientInternals.onClose` listeners in a 2.6 `Client`'s
// `_closeListeners`, which runs them when its connection closes or a fresh connect replaces it.
// A 2.5 `Client` has no such set, so this adds one and runs it from the public `onclose` and
// `connect`. Remove it with this package once 2.6.0 ships.

interface WithCloseListeners {
  _closeListeners?: Set<() => void>
}

/** Gives `client` the `_closeListeners` set a 2.6 `Client` has, run as 2.6 runs it. */
export function installCloseListeners(client: Client): void {
  const target = client as Client & WithCloseListeners
  if (target._closeListeners !== undefined) return
  const listeners = new Set<() => void>()
  target._closeListeners = listeners

  // A snapshot, so a listener that adds or removes another does not change who runs this time;
  // one that throws goes to `onerror` and the rest still run.
  const runListeners = () => {
    for (const listener of Array.from(listeners)) {
      try {
        listener()
      } catch (error) {
        client.onerror?.(error instanceof Error ? error : new Error(String(error)))
      }
    }
  }

  // The client calls `onclose` when its transport closes. The listeners run first, as in 2.6,
  // then whatever the application sets as `onclose`, before or after this.
  let applicationOnClose = client.onclose
  const onclose = () => {
    try {
      runListeners()
    } finally {
      applicationOnClose?.()
    }
  }
  Object.defineProperty(client, 'onclose', {
    configurable: true,
    enumerable: true,
    get: () => onclose,
    set: (value: (() => void) | undefined) => {
      applicationOnClose = value
    },
  })

  // A connect while a transport is still attached replaces that connection without closing it.
  const connect = client.connect.bind(client)
  client.connect = (async (...args: Parameters<Client['connect']>) => {
    if (client.transport !== undefined) runListeners()
    return connect(...args)
  }) as Client['connect']
}
