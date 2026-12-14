export const MCP_PARAM_HEADER_PREFIX = 'Mcp-Param-'
const X_MCP_HEADER_KEY = 'x-mcp-header'
const RFC9110_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const PERMITTED_TYPES: ReadonlySet<string> = new Set(['string', 'integer', 'boolean'])

const BASE64_SENTINEL_PREFIX = '=?base64?'
const BASE64_SENTINEL_SUFFIX = '?='

const UNREACHABLE_SINGLE_KEYWORDS = [
  'items',
  'additionalProperties',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
] as const

const UNREACHABLE_ARRAY_KEYWORDS = ['items', 'prefixItems', 'oneOf', 'anyOf', 'allOf'] as const

const UNREACHABLE_OBJECT_KEYWORDS = [
  'patternProperties',
  'dependentSchemas',
  '$defs',
  'definitions',
] as const

export interface XMcpHeaderDeclaration {
  path: readonly string[]
  headerName: string
  type: string
}

export type XMcpHeaderScanResult =
  | { valid: true; declarations: readonly XMcpHeaderDeclaration[] }
  | {
      valid: false
      reason: string
      declarations?: readonly XMcpHeaderDeclaration[]
    }

function pathName(path: readonly string[]): string {
  return path.length === 0 ? '<root>' : path.join('.')
}

export function scanXMcpHeaderDeclarations(inputSchema: unknown): XMcpHeaderScanResult {
  const declarations: XMcpHeaderDeclaration[] = []
  const seenLower = new Map<string, string>()
  let numberFault: string | undefined

  const visit = (
    node: unknown,
    path: readonly string[],
    reachable: boolean,
  ): string | undefined => {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) {
      return undefined
    }
    const schema = node as Record<string, unknown>

    if (X_MCP_HEADER_KEY in schema) {
      if (!reachable || path.length === 0) {
        return `${pathName(path)}: x-mcp-header is only permitted on properties statically reachable via a chain of 'properties' keys`
      }
      const raw = schema[X_MCP_HEADER_KEY]
      if (typeof raw !== 'string' || raw.length === 0) {
        return `${pathName(path)}: x-mcp-header MUST be a non-empty string`
      }
      if (!RFC9110_TOKEN.test(raw)) {
        return `${pathName(path)}: x-mcp-header '${raw}' is not a valid RFC 9110 token`
      }
      const type = typeof schema.type === 'string' ? schema.type : undefined
      if (type === undefined || !PERMITTED_TYPES.has(type)) {
        const fault = `${pathName(path)}: x-mcp-header is only permitted on primitive-typed properties (string, integer, boolean); got ${type ?? '<none>'}`
        if (type !== 'number') return fault
        numberFault ??= fault
      }
      const lower = raw.toLowerCase()
      const prior = seenLower.get(lower)
      if (prior !== undefined) {
        return `x-mcp-header '${raw}' is not case-insensitively unique (also declared as '${prior}')`
      }
      seenLower.set(lower, raw)
      declarations.push({ path, headerName: raw, type: type ?? 'number' })
    }

    const properties = schema.properties
    if (properties !== null && typeof properties === 'object' && !Array.isArray(properties)) {
      for (const [key, child] of Object.entries(properties as Record<string, unknown>)) {
        const fault = visit(child, [...path, key], reachable)
        if (fault !== undefined) return fault
      }
    }

    for (const kw of UNREACHABLE_SINGLE_KEYWORDS) {
      if (kw in schema && !Array.isArray(schema[kw])) {
        const fault = visit(schema[kw], [...path, kw], false)
        if (fault !== undefined) return fault
      }
    }

    for (const kw of UNREACHABLE_ARRAY_KEYWORDS) {
      const value = schema[kw]
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i += 1) {
          const fault = visit(value[i], [...path, kw, String(i)], false)
          if (fault !== undefined) return fault
        }
      }
    }

    for (const kw of UNREACHABLE_OBJECT_KEYWORDS) {
      const value = schema[kw]
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
          const fault = visit(child, [...path, kw, key], false)
          if (fault !== undefined) return fault
        }
      }
    }

    return undefined
  }

  const fault = visit(inputSchema, [], true)
  if (fault !== undefined) {
    return { valid: false, reason: fault }
  }
  if (numberFault !== undefined) {
    return { valid: false, reason: numberFault, declarations }
  }
  return { valid: true, declarations }
}

function mcpParamPrimitiveToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) return undefined
    return String(value)
  }
  return undefined
}

function needsBase64(value: string): boolean {
  if (value.length === 0) return true
  if (value.startsWith(BASE64_SENTINEL_PREFIX) && value.endsWith(BASE64_SENTINEL_SUFFIX)) {
    return true
  }
  if (value !== value.trim()) return true
  for (let i = 0; i < value.length; i += 1) {
    const code = value.codePointAt(i)!
    if (code === 0x09 || (code >= 0x20 && code <= 0x7e)) continue
    return true
  }
  return false
}

const utf8Encoder = new TextEncoder()

function encodeMcpParamValue(value: string): string {
  if (!needsBase64(value)) return value
  const bytes = utf8Encoder.encode(value)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte)
  }
  return `${BASE64_SENTINEL_PREFIX}${btoa(binary)}${BASE64_SENTINEL_SUFFIX}`
}

function valueAtPath(root: unknown, path: readonly string[]): unknown {
  let node: unknown = root
  for (const key of path) {
    if (node === null || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[key]
  }
  return node
}

export function buildMcpParamHeaders(
  declarations: readonly XMcpHeaderDeclaration[],
  args: Record<string, unknown> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const decl of declarations) {
    const raw = valueAtPath(args, decl.path)
    if (raw === undefined || raw === null) continue
    const stringValue = mcpParamPrimitiveToString(raw)
    if (stringValue === undefined) continue
    out[`${MCP_PARAM_HEADER_PREFIX}${decl.headerName}`] = encodeMcpParamValue(stringValue)
  }
  return out
}
