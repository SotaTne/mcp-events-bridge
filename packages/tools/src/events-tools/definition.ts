import type { AuthInfo, ToolAnnotations } from '@modelcontextprotocol/server'

/** One tool, for frameworks that do not register tools on an `McpServer`. */
export interface EventsToolDefinition {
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

export const readOnlyAnnotations: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}
