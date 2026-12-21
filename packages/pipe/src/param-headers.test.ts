import { describe, expect, it } from 'vitest'
import { buildMcpParamHeaders, paramHeaders, scanXMcpHeaderDeclarations } from './param-headers'

const field = { 'x-mcp-header': 'Key', type: 'string' }
const declarations = scanXMcpHeaderDeclarations({
  properties: { item: { properties: { key: field } }, ignored: { items: field } },
})
const build = (key: unknown) =>
  buildMcpParamHeaders(declarations, { item: { key }, other: 'private' })

it('follows property paths only and ignores inherited or absent values', () => {
  expect(declarations).toEqual([{ path: ['item', 'key'], headerName: 'Key' }])
  expect(buildMcpParamHeaders(declarations, { item: Object.create({ key: 'secret' }) })).toEqual({})
  expect(buildMcpParamHeaders(declarations)).toEqual({})
})
it.each([
  ['plain\ttext', 'plain\ttext'],
  [false, 'false'],
  [0, '0'],
  [1.25, '1.25'],
  [Number.MAX_SAFE_INTEGER, '9007199254740991'],
  ['', '=?base64??='],
  ['仕事', '=?base64?5LuV5LqL?='],
  [' a ', '=?base64?IGEg?='],
  ['a\r\nb', '=?base64?YQ0KYg==?='],
  ['=?base64?YQ==?=', '=?base64?PT9iYXNlNjQ/WVE9PT89?='],
] as const)('encodes %j as a single safe HTTP header', (input, expected) => {
  expect(build(input)).toEqual({ 'Mcp-Param-Key': expected })
})
it('omits non-primitives and numbers that cannot round-trip', () => {
  for (const value of [undefined, null, {}, [], Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
    expect(build(value)).toEqual({})
})

describe('paramHeaders', () => {
  const event = {
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string', 'x-mcp-header': 'Repository' } },
    },
  }

  it('対象イベントが宣言した引数だけをヘッダーに含める', () => {
    expect(paramHeaders(event, { key: 'repo', private: 'secret' })).toEqual({
      'Mcp-Param-Repository': 'repo',
    })
  })

  it('イベントが見つからなければヘッダーを付けない', () => {
    expect(paramHeaders(undefined, { key: 'repo' })).toEqual({})
  })
})
