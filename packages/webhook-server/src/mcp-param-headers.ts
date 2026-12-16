// Ported from @modelcontextprotocol/core-internal `src/shared/mcpParamHeaders.ts` in
// modelcontextprotocol/typescript-sdk at abf757e (Apache-2.0; see THIRD_PARTY_LICENSES.md).
// Changed for this package: only the parts that check `Mcp-Param-*` headers against a request
// body (SEP-2243) are kept, and a mismatch is returned as `{ header, message }` instead of an
// HTTP rejection. Remove it once @modelcontextprotocol/server 2.6.0 checks events requests itself.

export const HEADER_MISMATCH_ERROR_CODE = -32_020

const MCP_PARAM_HEADER_PREFIX = 'Mcp-Param-'
const X_MCP_HEADER_KEY = 'x-mcp-header'

export interface XMcpHeaderDeclaration {
  path: readonly string[]
  headerName: string
  type: string
}

export interface ParamHeaderMismatch {
  header: string
  message: string
}

const RFC9110_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const PERMITTED_X_MCP_HEADER_TYPES: ReadonlySet<string> = new Set(['string', 'integer', 'boolean'])

const NON_REACHABLE_SUBSCHEMA_KEYWORDS = [
  'items',
  'prefixItems',
  'contains',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'patternProperties',
  'dependentSchemas',
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'if',
  'then',
  'else',
  '$defs',
  'definitions',
] as const

const OBJECT_VALUED_SUBSCHEMA_KEYWORDS: ReadonlySet<string> = new Set([
  'patternProperties',
  'dependentSchemas',
  '$defs',
  'definitions',
])

// The `x-mcp-header` declarations of a JSON inputSchema, or `undefined` when one is invalid.
// A `number`-typed declaration is invalid but still checked, as upstream does.
export function scanXMcpHeaderDeclarations(
  inputSchema: unknown,
): readonly XMcpHeaderDeclaration[] | undefined {
  const declarations: XMcpHeaderDeclaration[] = []
  const seenLower = new Set<string>()

  const visit = (node: unknown, path: readonly string[], reachable: boolean): boolean => {
    if (node === null || typeof node !== 'object') return true
    const schema = node as Record<string, unknown>
    if (X_MCP_HEADER_KEY in schema) {
      if (!reachable || path.length === 0) return false
      const raw = schema[X_MCP_HEADER_KEY]
      if (typeof raw !== 'string' || raw.length === 0 || !RFC9110_TOKEN.test(raw)) return false
      const type = typeof schema.type === 'string' ? schema.type : undefined
      if (type === undefined || (!PERMITTED_X_MCP_HEADER_TYPES.has(type) && type !== 'number')) {
        return false
      }
      const lower = raw.toLowerCase()
      if (seenLower.has(lower)) return false
      seenLower.add(lower)
      declarations.push({ path, headerName: raw, type })
    }
    const properties = schema.properties
    if (properties !== null && typeof properties === 'object') {
      for (const [key, child] of Object.entries(properties as Record<string, unknown>)) {
        if (!visit(child, [...path, key], reachable)) return false
      }
    }
    for (const keyword of NON_REACHABLE_SUBSCHEMA_KEYWORDS) {
      const sub = schema[keyword]
      if (sub === undefined) continue
      const branches: unknown[] = Array.isArray(sub)
        ? sub
        : sub !== null && typeof sub === 'object' && OBJECT_VALUED_SUBSCHEMA_KEYWORDS.has(keyword)
          ? Object.values(sub as Record<string, unknown>)
          : [sub]
      for (const branch of branches) {
        if (!visit(branch, [...path, `<${keyword}>`], false)) return false
      }
    }
    return true
  }

  return visit(inputSchema, [], true) ? declarations : undefined
}

const BASE64_SENTINEL_PREFIX = '=?base64?'
const BASE64_SENTINEL_SUFFIX = '?='
const BASE64_CANONICAL = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const CANONICAL_DECIMAL = /^-?\d+(\.\d+)?$/

function primitiveToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) return undefined
    return String(value)
  }
  return undefined
}

function decodeValue(value: string): string | undefined {
  if (!(value.startsWith(BASE64_SENTINEL_PREFIX) && value.endsWith(BASE64_SENTINEL_SUFFIX))) {
    return value
  }
  const b64 = value.slice(
    BASE64_SENTINEL_PREFIX.length,
    value.length - BASE64_SENTINEL_SUFFIX.length,
  )
  if (!BASE64_CANONICAL.test(b64)) return undefined
  try {
    const bytes = Uint8Array.from(atob(b64), (char) => char.codePointAt(0)!)
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

function valueAtPath(root: unknown, path: readonly string[]): unknown {
  let node: unknown = root
  for (const key of path) {
    if (node === null || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[key]
  }
  return node
}

function pathName(path: readonly string[]): string {
  return path.length === 0 ? '<root>' : path.join('.')
}

// The first declaration whose `Mcp-Param-*` header disagrees with the body `arguments`, if any.
export function findParamHeaderMismatch(
  declarations: readonly XMcpHeaderDeclaration[],
  args: unknown,
  headers: Headers,
): ParamHeaderMismatch | undefined {
  for (const declaration of declarations) {
    const header = `${MCP_PARAM_HEADER_PREFIX}${declaration.headerName}`
    const headerValue = headers.get(header)
    const bodyRaw = valueAtPath(args, declaration.path)
    const at = pathName(declaration.path)
    if (bodyRaw === undefined || bodyRaw === null) continue
    if (typeof bodyRaw === 'object') {
      return {
        header,
        message:
          headerValue === null
            ? `the body carries a non-primitive ${at} but the ${header} header is absent`
            : `the ${header} header is present but the body carries a non-primitive ${at}`,
      }
    }
    const bodyString = primitiveToString(bodyRaw)
    if (bodyString === undefined) {
      if (headerValue === null) continue
      return {
        header,
        message: `the ${header} header cannot be compared with ${at}=${JSON.stringify(bodyRaw)}, which has no header form`,
      }
    }
    if (headerValue === null) {
      return {
        header,
        message: `the body carries ${at}=${JSON.stringify(bodyRaw)} but the ${header} header is absent`,
      }
    }
    const decoded = decodeValue(headerValue)
    if (decoded === undefined) {
      return { header, message: `the ${header} header carries an invalid Base64 sentinel value` }
    }
    const numericComparable =
      (declaration.type === 'integer' || declaration.type === 'number') &&
      CANONICAL_DECIMAL.test(decoded) &&
      typeof bodyRaw === 'number'
    const equal = numericComparable ? Number(decoded) === bodyRaw : decoded === bodyString
    if (!equal) {
      return {
        header,
        message: `the ${header} header decodes to ${JSON.stringify(decoded)} but the body carries ${at}=${JSON.stringify(bodyRaw)}`,
      }
    }
  }
  return undefined
}
