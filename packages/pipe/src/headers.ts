import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { buildMcpParamHeaders, scanXMcpHeaderDeclarations } from './param-headers'

export async function eventHeaders(
  receiver: Pick<EventsClientExtension, 'list'>,
  params: { name: string; arguments?: Record<string, unknown> },
) {
  const { events } = await receiver.list()
  const event = events.find(({ name }) => name === params.name)
  return buildMcpParamHeaders(scanXMcpHeaderDeclarations(event?.inputSchema), params.arguments)
}
