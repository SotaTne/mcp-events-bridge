import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

type Declaration = { path: string[]; headerName: string }
type ParamHeaders = Record<string, string>

export async function eventHeaders(
  events: Pick<EventsClientExtension, 'list'>,
  params: { name: string; arguments?: Record<string, unknown> },
): Promise<ParamHeaders> {
  const { events: descriptors } = await events.list()
  const event = descriptors.find(({ name }) => name === params.name)
  const declarations = scanXMcpHeaderDeclarations(event?.inputSchema)
  return buildMcpParamHeaders(declarations, params.arguments)
}

// The SDK validates x-mcp-header declarations during list() (SEP-2243).
export function scanXMcpHeaderDeclarations(schema: unknown): Declaration[] {
  const declarations: Declaration[] = []

  function visit(node: unknown, path: string[]): void {
    if (!isObject(node)) return

    const headerName = node['x-mcp-header']
    if (path.length > 0 && typeof headerName === 'string') {
      declarations.push({ path, headerName })
    }

    if (!isObject(node.properties)) return
    for (const [key, child] of Object.entries(node.properties)) {
      visit(child, [...path, key])
    }
  }

  visit(schema, [])
  return declarations
}

export function buildMcpParamHeaders(
  declarations: readonly Declaration[],
  args?: Record<string, unknown>,
): ParamHeaders {
  const headers: ParamHeaders = {}
  for (const { path, headerName } of declarations) {
    const value = readArgument(args, path)
    if (!isHeaderValue(value)) continue

    headers[`Mcp-Param-${headerName}`] = encodeHeaderValue(String(value))
  }
  return headers
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function readArgument(value: unknown, path: readonly string[]): unknown {
  for (const key of path) {
    if (!isObject(value) || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}

function isHeaderValue(value: unknown): value is string | boolean | number {
  if (typeof value !== 'number') return typeof value === 'string' || typeof value === 'boolean'
  if (Number.isInteger(value)) return Number.isSafeInteger(value)
  return Number.isFinite(value)
}

function encodeHeaderValue(text: string): string {
  const isPlainAscii = /^[\t -~]+$/.test(text) && text === text.trim()
  // Escape literal markers so the receiver decodes the original text exactly once.
  const looksEncoded = text.startsWith('=?base64?') && text.endsWith('?=')
  if (isPlainAscii && !looksEncoded) return text

  const bytes = new TextEncoder().encode(text)
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
  return `=?base64?${btoa(binary)}?=`
}
