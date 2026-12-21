import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

export async function eventHeaders(
  receiver: Pick<EventsClientExtension, 'list'>,
  params: { name: string; arguments?: Record<string, unknown> },
) {
  const { events } = await receiver.list()
  const event = events.find(({ name }) => name === params.name)
  return buildMcpParamHeaders(scanXMcpHeaderDeclarations(event?.inputSchema), params.arguments)
}

// SEP-2243. EventsClientExtension.list() already excludes invalid declarations.
// Only retain paths and names from that validated schema, never argument values.
type Declaration = { path: string[]; headerName: string }

export function scanXMcpHeaderDeclarations(schema: unknown): Declaration[] {
  const declarations: Declaration[] = []
  function visit(node: unknown, path: string[]) {
    if (!node || typeof node !== 'object') return
    if ('x-mcp-header' in node && typeof node['x-mcp-header'] === 'string' && path.length) {
      declarations.push({ path, headerName: node['x-mcp-header'] })
    }
    if ('properties' in node && node.properties && typeof node.properties === 'object') {
      for (const [key, child] of Object.entries(node.properties)) visit(child, [...path, key])
    }
  }
  visit(schema, [])
  return declarations
}

function encode(text: string) {
  if (
    text &&
    text === text.trim() &&
    /^[\t -~]+$/.test(text) &&
    !(text.startsWith('=?base64?') && text.endsWith('?='))
  )
    return text
  const bytes = new TextEncoder().encode(text)
  return '=?base64?' + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) + '?='
}

export function buildMcpParamHeaders(
  declarations: readonly Declaration[],
  args?: Record<string, unknown>,
) {
  const headers: Record<string, string> = {}
  for (const { path, headerName } of declarations) {
    let value: unknown = args
    for (const key of path) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) {
        value = undefined
        break
      }
      value = (value as Record<string, unknown>)[key]
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
        continue
    } else if (typeof value !== 'string' && typeof value !== 'boolean') continue
    headers['Mcp-Param-' + headerName] = encode(String(value))
  }
  return headers
}
