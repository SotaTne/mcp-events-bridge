import type { AuthInfo, ToolAnnotations } from '@modelcontextprotocol/server'

/** One tool, for frameworks that do not register tools on an `McpServer`. */
export interface EventToolDefinition {
  name: string
  title: string
  description: string
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>
  annotations: ToolAnnotations
  /** Runs the tool. Check `args` against `inputSchema` first, as tool frameworks do. */
  execute(
    args: Record<string, unknown>,
    authInfo: AuthInfo | undefined,
  ): Promise<Record<string, unknown>>
}

export const readOnly: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** Safe to repeat, but not read-only. */
export const changesSubscription: ToolAnnotations = { ...readOnly, readOnlyHint: false }

/** The arguments that say which events are meant. */
export const eventTarget = {
  name: { type: 'string', description: 'An event type from events_list.' },
  arguments: {
    type: 'object',
    description: "Arguments that match the event type's inputSchema.",
  },
}
