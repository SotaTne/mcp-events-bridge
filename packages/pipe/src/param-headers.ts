// Mirror annotated JSON Schema properties for SDK 2.6 single requests (SEP-2243).
export function paramHeaders(schema: Record<string, unknown>, args?: Record<string, unknown>) {
  const headers: Record<string, string> = {}
  function visit(node: unknown, value: unknown) {
    if (!node || typeof node !== 'object' || value == null) return
    const header = 'x-mcp-header' in node && node['x-mcp-header']
    if (typeof header === 'string' && ['string', 'number', 'boolean'].includes(typeof value)) {
      const text = String(value)
      const plain =
        text &&
        text.trim() === text &&
        /^[\t -~]+$/.test(text) &&
        !(text.startsWith('=?base64?') && text.endsWith('?='))
      headers['Mcp-Param-' + header] = plain
        ? text
        : '=?base64?' +
          btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join('')) +
          '?='
    }
    if (
      'properties' in node &&
      node.properties &&
      typeof node.properties === 'object' &&
      typeof value === 'object'
    ) {
      for (const [name, child] of Object.entries(node.properties)) {
        if (Object.hasOwn(value, name)) visit(child, (value as Record<string, unknown>)[name])
      }
    }
  }
  visit(schema, args)
  return headers
}
