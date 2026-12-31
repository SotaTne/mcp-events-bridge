import type { Bytes } from './bytes'

/** A WebSocket that is open, to read from when it suits. */
export interface Socket {
  send(message: Bytes): void
  /** The next message. Rejects when the other side closed the connection, or time is up. */
  receive(): Promise<Bytes>
  close(): void
}

/** Rejects when the connection does not open before the signal aborts. */
export async function openSocket(url: string, token: string, signal: AbortSignal): Promise<Socket> {
  const headers = { Authorization: `Bearer ${token}` }
  // The standard WebSocket takes no headers. Node.js lets it, and Workers have a way of their own.
  return 'WebSocketPair' in globalThis
    ? openOnWorkers(url, headers, signal)
    : openOnNode(url, headers, signal)
}

async function openOnNode(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Socket> {
  const NodeWebSocket = WebSocket as unknown as new (
    url: string,
    options: { headers: Record<string, string> },
  ) => WebSocket
  const webSocket = new NodeWebSocket(url, { headers })
  const socket = socketOf(webSocket, signal)
  const { promise: opened, resolve, reject } = Promise.withResolvers<void>()
  webSocket.addEventListener('open', () => resolve())
  webSocket.addEventListener('close', () => reject(new Error('The connection did not open')))
  signal.addEventListener('abort', () => reject(signal.reason))
  try {
    await opened
  } catch (error) {
    webSocket.close()
    throw error
  }
  return socket
}

async function openOnWorkers(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Socket> {
  const { webSocket, status } = (await fetch(url.replace('wss:', 'https:'), {
    headers: { ...headers, Upgrade: 'websocket' },
    redirect: 'manual',
    signal,
  })) as Response & { webSocket?: (WebSocket & { accept(): void }) | null }
  if (!webSocket) throw new Error(`The connection did not open: HTTP ${status}`)
  const socket = socketOf(webSocket, signal)
  webSocket.accept()
  return socket
}

/** Listens from now on, so nothing that comes before the first `receive` is lost. */
function socketOf(webSocket: WebSocket, signal: AbortSignal): Socket {
  webSocket.binaryType = 'arraybuffer'
  const messages = new ReadableStream<Bytes>({
    start(controller) {
      webSocket.addEventListener(
        'message',
        ({ data }: MessageEvent<ArrayBuffer>) => controller.enqueue(new Uint8Array(data)),
        { signal },
      )
      webSocket.addEventListener('close', () => controller.close(), { signal, once: true })
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
    },
  }).getReader()
  return {
    send: (message) => webSocket.send(message),
    async receive() {
      const { value } = await messages.read()
      if (!value) throw new Error('Muse closed the connection')
      return value
    },
    close: () => webSocket.close(),
  }
}
