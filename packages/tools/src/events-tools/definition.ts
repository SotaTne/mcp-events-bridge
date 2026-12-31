import { fromJsonSchema, type AuthInfo, type ToolAnnotations } from '@modelcontextprotocol/server'

/** One tool, for frameworks that do not register tools on an `McpServer`. */
export interface EventsToolDefinition<Args = Record<string, unknown>> {
  name: string
  title: string
  description: string
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>
  annotations: ToolAnnotations
  /**
   * Runs the tool. Rejects when `args` do not match `inputSchema`. `_meta` is that of the tool
   * call, for `destinationOf` to tell agents apart.
   */
  execute: (
    args: Args,
    authInfo: AuthInfo | undefined,
    _meta?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>
}

/**
 * A tool that gets its arguments checked and typed. Nothing compares `Args` with the
 * `inputSchema`, so change both together.
 */
export function defineTool<Args>({
  execute,
  ...tool
}: EventsToolDefinition<Args>): EventsToolDefinition {
  return {
    ...tool,
    async execute(args, ...rest) {
      const checked = await fromJsonSchema<Args>(tool.inputSchema)['~standard'].validate(args)
      if (checked.issues) {
        throw new Error(`Invalid arguments: ${checked.issues.map((it) => it.message).join(', ')}`)
      }
      return execute(checked.value, ...rest)
    },
  }
}

export const readOnlyAnnotations: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** They change what the agent is told about, never the events or anything else on the server. */
export const subscriptionAnnotations: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/**
 * For the tools that start receiving events. An agent that supports MCP Events sees them too, and
 * would be told twice, or through a connector that does not reach it.
 */
export const PREFER_MCP_EVENTS_NOTE =
  'If you can receive MCP Events without these tools, do that instead.'

/** For the tools that list subscriptions. Whether two overlap is for the server to know. */
export const OVERLAP_NOTE =
  'Two of the same event type can both bring the same event, so unsubscribe from any you do not need.'

/** What says which event type, and which of its events. */
export const eventTypeProperties = {
  name: { type: 'string', description: 'An event type from events_list.' },
  arguments: {
    type: 'object',
    description: "Arguments that match the event type's inputSchema.",
  },
}

/** The same for subscribing and unsubscribing: these two find the subscription again. */
export const subscriptionTargetSchema = {
  type: 'object',
  properties: eventTypeProperties,
  required: ['name'],
  additionalProperties: false,
}
