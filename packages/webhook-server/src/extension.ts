import { ProtocolError } from '@modelcontextprotocol/server'
import type {
  JSONRPCRequest,
  ServerExtension,
  ServerExtensionContext,
} from '@modelcontextprotocol/server'
import {
  EVENTS_EXTENSION_ID,
  EVENTS_LIST_METHOD,
  EVENTS_POLL_METHOD,
  EVENTS_STREAM_METHOD,
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
  EventsError,
  EventsExtension as OfficialEventsExtension,
} from 'sdk-server-preview/ext/events'
import type {
  CheckEventDefinition,
  EmitOnlyEventDefinition,
  EmitOnlyEventHandle,
  EventHandle,
  EventsOptions,
  WebhookRedelivery,
} from 'sdk-server-preview/ext/events'
import type { StandardSchemaWithJSON } from 'sdk-server-preview'

import {
  findParamHeaderMismatch,
  HEADER_MISMATCH_ERROR_CODE,
  scanXMcpHeaderDeclarations,
} from './mcp-param-headers'
import type { XMcpHeaderDeclaration } from './mcp-param-headers'

type DefaultSchema = StandardSchemaWithJSON<Record<string, unknown>>
type AnyEventDefinition =
  | EmitOnlyEventDefinition<StandardSchemaWithJSON, StandardSchemaWithJSON>
  | CheckEventDefinition<StandardSchemaWithJSON, StandardSchemaWithJSON>
type OfficialContext = Parameters<OfficialEventsExtension['setup']>[0]

const FIRST_MODERN_PROTOCOL_VERSION = '2026-07-28'
const NAMED_EVENT_METHODS = [
  EVENTS_POLL_METHOD,
  EVENTS_STREAM_METHOD,
  EVENTS_SUBSCRIBE_METHOD,
  EVENTS_UNSUBSCRIBE_METHOD,
]

interface Registration {
  // The `x-mcp-header` declarations of the event type's inputSchema; `undefined` when invalid.
  readonly declarations: readonly XMcpHeaderDeclaration[] | undefined
}

/**
 * The official MCP Events server extension, set up on a `@modelcontextprotocol/server` 2.5
 * `McpServer`. On top of the official class it does through public APIs what 2.5 cannot do for it:
 *
 * - leaves Events out of a legacy (`2025-11-25`) `initialize` result;
 * - checks the `Mcp-Param-*` headers of `events/*` requests against their `arguments`, answering a
 *   mismatch with `-32020` (an HTTP `200` carrying the JSON-RPC error, where 2.6 answers `400`);
 * - serves no push delivery: `events/list` does not offer it and `events/stream` is refused.
 *
 * It holds the official extension rather than extending it, so that it is a `ServerExtension` of
 * the 2.5 `McpServer` the application passes it to.
 */
export class EventsExtension implements ServerExtension {
  readonly id = EVENTS_EXTENSION_ID
  readonly #official: OfficialEventsExtension
  readonly #registrations = new Map<string, Registration>()

  constructor(options?: EventsOptions) {
    this.#official = new OfficialEventsExtension(options)
  }

  setup(ctx: ServerExtensionContext): void {
    this.#official.setup(ctx as unknown as OfficialContext)
    const server = ctx.mcp.server

    ctx.use('initialize', async (request, requestCtx, next) =>
      withoutEventsCapability(await next(request, requestCtx)),
    )
    ctx.use(EVENTS_LIST_METHOD, async (request, requestCtx, next) =>
      withoutPush(await next(request, requestCtx)),
    )
    for (const method of NAMED_EVENT_METHODS) {
      ctx.use(method, (request, requestCtx, next) => {
        const version = server.getNegotiatedProtocolVersion() ?? ''
        const headers = requestCtx.http?.req?.headers
        if (headers !== undefined && version >= FIRST_MODERN_PROTOCOL_VERSION) {
          this.#checkParamHeaders(request, headers)
        }
        return next(request, requestCtx)
      })
    }
    ctx.use(EVENTS_STREAM_METHOD, () => {
      throw new EventsError('unsupported', 'This server does not offer push delivery', {
        feature: 'deliveryMode',
        value: 'push',
      })
    })
  }

  registerEvent<
    I extends StandardSchemaWithJSON = DefaultSchema,
    P extends StandardSchemaWithJSON = DefaultSchema,
  >(
    name: string,
    definition: EmitOnlyEventDefinition<I, P>,
  ): EmitOnlyEventHandle<StandardSchemaWithJSON.InferInput<P>>
  registerEvent<
    I extends StandardSchemaWithJSON = DefaultSchema,
    P extends StandardSchemaWithJSON = DefaultSchema,
  >(name: string, definition: CheckEventDefinition<I, P>): EventHandle
  registerEvent(name: string, definition: AnyEventDefinition): EventHandle {
    const handle = this.#official.registerEvent(name, definition as never) as EventHandle
    let registration = this.#register(name, definition.inputSchema)
    return {
      ...handle,
      update: (changes) => {
        handle.update(changes)
        if (changes.inputSchema !== undefined) {
          registration = this.#register(name, changes.inputSchema)
        }
      },
      remove: () => {
        handle.remove()
        if (this.#registrations.get(name) === registration) this.#registrations.delete(name)
      },
    }
  }

  /** See the official `EventsExtension.settled`. */
  settled(options?: { signal?: AbortSignal }): Promise<void> {
    return this.#official.settled(options)
  }

  /** See the official `EventsExtension.redeliver`. */
  redeliver(redelivery: WebhookRedelivery): Promise<void> {
    return this.#official.redeliver(redelivery)
  }

  #register(name: string, inputSchema: StandardSchemaWithJSON | undefined): Registration {
    const registration: Registration = {
      declarations:
        inputSchema === undefined
          ? []
          : scanXMcpHeaderDeclarations(
              inputSchema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }),
            ),
    }
    this.#registrations.set(name, registration)
    return registration
  }

  #checkParamHeaders(request: JSONRPCRequest, headers: Headers): void {
    const params = request.params as { name?: unknown; arguments?: unknown } | undefined
    if (typeof params?.name !== 'string') return
    const declarations = this.#registrations.get(params.name)?.declarations
    if (declarations === undefined || declarations.length === 0) return
    const mismatch = findParamHeaderMismatch(declarations, params.arguments, headers)
    if (mismatch === undefined) return
    throw new ProtocolError(
      HEADER_MISMATCH_ERROR_CODE,
      `Bad Request: the request headers and body disagree: ${mismatch.message}`,
      { mismatch: { header: mismatch.header, body: mismatch.message } },
    )
  }
}

function withoutEventsCapability<T>(result: T): T {
  const capabilities = (result as { capabilities?: { extensions?: Record<string, unknown> } })
    .capabilities
  const extensions = capabilities?.extensions
  if (extensions === undefined || !(EVENTS_EXTENSION_ID in extensions)) return result
  const { [EVENTS_EXTENSION_ID]: _events, ...rest } = extensions
  const { extensions: _extensions, ...others } = capabilities!
  return {
    ...result,
    capabilities: Object.keys(rest).length === 0 ? others : { ...others, extensions: rest },
  }
}

function withoutPush<T>(result: T): T {
  const events = (result as { events?: { delivery?: unknown }[] }).events
  if (!Array.isArray(events)) return result
  return {
    ...result,
    events: events
      .map((descriptor) =>
        Array.isArray(descriptor.delivery)
          ? { ...descriptor, delivery: descriptor.delivery.filter((mode) => mode !== 'push') }
          : descriptor,
      )
      .filter(
        (descriptor) => !Array.isArray(descriptor.delivery) || descriptor.delivery.length > 0,
      ),
  }
}
