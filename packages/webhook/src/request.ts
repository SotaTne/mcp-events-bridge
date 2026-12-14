import {
  type Client,
  ProtocolError,
  type RequestOptions,
  SdkError,
  SdkErrorCode,
  type StandardSchemaV1,
} from '@modelcontextprotocol/client'
import { EVENTS_LIST_METHOD, HEADER_MISMATCH_ERROR_CODE } from './constants'
import { EventsError } from './errors'
import {
  buildMcpParamHeaders,
  scanXMcpHeaderDeclarations,
  type XMcpHeaderDeclaration,
} from './param-headers'
import { type EventDescriptor, type ListEventsResult, ListEventsResultSchema } from './schemas'

export interface ParamMirror {
  name: string
  arguments?: Record<string, unknown>
}

const MAX_LIST_PAGES = 1000

export function asEventsError(error: unknown): unknown {
  if (!(error instanceof ProtocolError) || error instanceof EventsError) {
    return error
  }
  return EventsError.fromProtocolError(error) ?? error
}

function isBrowserEnvironment(): boolean {
  return typeof globalThis.window !== 'undefined' && typeof globalThis.document !== 'undefined'
}

// Structural, as the SDK's detectProbeTransportKind does: a constructor name does not survive minification.
function isStdioTransport(transport: object): boolean {
  return 'stderr' in transport && 'pid' in transport
}

export class EventsConnection {
  readonly client: Client
  readonly #descriptors = new Map<
    string,
    {
      descriptor: EventDescriptor
      declarations: readonly XMcpHeaderDeclaration[]
    }
  >()
  readonly #closeListeners = new Set<() => void>()

  constructor(client: Client) {
    this.client = client

    let userOnClose = client.onclose
    let notifying = false
    const dispatchClose = (): void => {
      if (notifying) return
      notifying = true
      try {
        try {
          userOnClose?.()
        } finally {
          this.#notifyClose()
        }
      } finally {
        notifying = false
      }
    }

    Object.defineProperty(client, 'onclose', {
      configurable: true,
      enumerable: true,
      get: () => dispatchClose,
      set: (fn: (() => void) | undefined) => {
        if (fn !== dispatchClose) {
          userOnClose = fn
        }
      },
    })

    const originalConnect = client.connect.bind(client)
    client.connect = (async (transport, options) => {
      if (client.transport !== undefined) {
        this.#notifyClose()
      }
      return originalConnect(transport, options)
    }) as Client['connect']
  }

  #notifyClose(): void {
    const listeners = [...this.#closeListeners]
    for (const listener of listeners) {
      try {
        listener()
      } catch (error) {
        this.report(error)
      }
    }
  }

  onClose(listener: () => void): () => void {
    this.#closeListeners.add(listener)
    return () => {
      this.#closeListeners.delete(listener)
    }
  }

  report(error: unknown): void {
    this.client.onerror?.(error instanceof Error ? error : new Error(String(error)))
  }

  descriptor(name: string): EventDescriptor | undefined {
    return this.#descriptors.get(name)?.descriptor
  }

  async list(cursor?: string, options?: RequestOptions): Promise<ListEventsResult> {
    const fetchPage = (at: string | undefined): Promise<ListEventsResult> =>
      this.request(
        EVENTS_LIST_METHOD,
        at === undefined ? {} : { cursor: at },
        ListEventsResultSchema,
        undefined,
        options,
      )

    let result: ListEventsResult
    if (cursor === undefined) {
      const allEvents: EventDescriptor[] = []
      let currentCursor: string | undefined
      let pageCount = 0
      let lastPage: ListEventsResult
      do {
        if (pageCount >= MAX_LIST_PAGES) {
          throw new SdkError(
            SdkErrorCode.ListPaginationExceeded,
            `events/list exceeded ${MAX_LIST_PAGES} pages`,
            { method: EVENTS_LIST_METHOD, listMaxPages: MAX_LIST_PAGES },
          )
        }
        lastPage = await fetchPage(currentCursor)
        allEvents.push(...lastPage.events)
        currentCursor = lastPage.nextCursor
        pageCount += 1
      } while (currentCursor !== undefined)

      result = { ...lastPage, events: allEvents }
      delete result.nextCursor
      this.#descriptors.clear()
    } else {
      result = await fetchPage(cursor)
    }

    result.events = result.events.filter((descriptor) => this.#cache(descriptor))
    return result
  }

  paramHeadersFor(name: string, args: Record<string, unknown> | undefined): Record<string, string> {
    const declarations = this.mirroring() ? this.#descriptors.get(name)?.declarations : undefined
    return declarations === undefined || declarations.length === 0
      ? {}
      : buildMcpParamHeaders(declarations, args)
  }

  mirroring(): boolean {
    return this.client.getProtocolEra() === 'modern' && !isBrowserEnvironment()
  }

  async request<S extends StandardSchemaV1>(
    method: string,
    params: Record<string, unknown>,
    schema: S,
    mirror: ParamMirror | undefined,
    options?: RequestOptions,
  ): Promise<StandardSchemaV1.InferOutput<S>> {
    const send = (): Promise<StandardSchemaV1.InferOutput<S>> => {
      const headers =
        mirror === undefined ? {} : this.paramHeadersFor(mirror.name, mirror.arguments)
      const sendOptions =
        Object.keys(headers).length === 0
          ? options
          : { ...options, headers: { ...options?.headers, ...headers } }
      return this.client.request({ method, params }, schema, sendOptions)
    }

    try {
      try {
        return await send()
      } catch (error) {
        if (
          mirror === undefined ||
          !(error instanceof ProtocolError && error.code === HEADER_MISMATCH_ERROR_CODE) ||
          !this.mirroring()
        ) {
          throw error
        }
        await this.list(undefined, options)
        return await send()
      }
    } catch (error) {
      throw asEventsError(error)
    }
  }

  #cache(descriptor: EventDescriptor): boolean {
    const scan = scanXMcpHeaderDeclarations(descriptor.inputSchema)
    const transport = this.client.transport
    if (!scan.valid && transport !== undefined && !isStdioTransport(transport)) {
      this.#descriptors.delete(descriptor.name)
      console.warn(
        `[mcp-events-bridge] excluding event type '${descriptor.name}' from events/list: invalid x-mcp-header declaration — ${scan.reason}`,
      )
      return false
    }
    this.#descriptors.set(descriptor.name, {
      descriptor,
      declarations: scan.valid ? scan.declarations : [],
    })
    return true
  }
}
