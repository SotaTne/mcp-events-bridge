import { describe, expect, it } from 'vitest'
import {
  buildMcpParamHeaders,
  encodeParamHeaders,
  scanXMcpHeaderDeclarations,
} from './param-headers'

const field = { 'x-mcp-header': 'Key', type: 'string' }
const declarations = scanXMcpHeaderDeclarations({
  properties: { item: { properties: { key: field } }, ignored: { items: field } },
})
const headersFor = (key: unknown) =>
  buildMcpParamHeaders(declarations, { item: { key }, other: 'private' })

it('follows property paths only and ignores inherited or absent values', () => {
  expect(declarations).toEqual([{ path: ['item', 'key'], headerName: 'Key' }])
  expect(buildMcpParamHeaders(declarations, { item: Object.create({ key: 'secret' }) })).toEqual({})
  expect(buildMcpParamHeaders(declarations)).toEqual({})
})
// The SDK builds these headers for its own requests but does not export the code.
// The cases follow its tests, so both sides encode a value the same way:
// https://github.com/modelcontextprotocol/typescript-sdk/blob/v2.6.0/packages/core-internal/test/shared/mcpParamHeaders.test.ts
it.each([
  ['plain ASCII', 'us-west1', 'us-west1'],
  ['inner spaces', 'a b c', 'a b c'],
  ['an inner tab', 'plain\ttext', 'plain\ttext'],
  ['true', true, 'true'],
  ['false', false, 'false'],
  ['zero', 0, '0'],
  ['a negative integer', -7, '-7'],
  ['a decimal', 1.25, '1.25'],
  ['the largest safe integer', Number.MAX_SAFE_INTEGER, '9007199254740991'],
])('sends %s as is', (_, input, expected) => {
  expect(headersFor(input)).toEqual({ 'Mcp-Param-Key': expected })
})

it.each([
  ['an empty string', '', '=?base64??='],
  ['non-ASCII text', 'Hello, 世界', '=?base64?SGVsbG8sIOS4lueVjA==?='],
  ['a leading space', ' lead', '=?base64?IGxlYWQ=?='],
  ['a trailing space', 'trail ', '=?base64?dHJhaWwg?='],
  ['a leading tab', '\tindent', '=?base64?CWluZGVudA==?='],
  ['a newline', 'line1\nline2', '=?base64?bGluZTEKbGluZTI=?='],
  // Unencoded, this would add a second header.
  ['CR and LF', 'foo\r\nX-Injected: bar', '=?base64?Zm9vDQpYLUluamVjdGVkOiBiYXI=?='],
  // Unencoded, the server would decode it to "literal".
  ['text that looks encoded', '=?base64?literal?=', '=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?='],
])('encodes %s as Base64', (_, input, expected) => {
  expect(headersFor(input)).toEqual({ 'Mcp-Param-Key': expected })
})

it('omits non-primitives and numbers that cannot round-trip', () => {
  for (const value of [undefined, null, {}, [], Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(headersFor(value)).toEqual({})
})

describe('encodeParamHeaders', () => {
  const event = {
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string', 'x-mcp-header': 'Repository' } },
    },
  }

  it('対象イベントが宣言した引数だけをヘッダーに含める', () => {
    expect(encodeParamHeaders(event, { key: 'repo', private: 'secret' })).toEqual({
      'Mcp-Param-Repository': 'repo',
    })
  })

  it('イベントが見つからなければヘッダーを付けない', () => {
    expect(encodeParamHeaders(undefined, { key: 'repo' })).toEqual({})
  })
})
