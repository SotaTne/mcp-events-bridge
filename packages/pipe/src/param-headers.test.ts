import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'
import { describe, expect, it, vi } from 'vitest'
import { buildMcpParamHeaders, eventHeaders, scanXMcpHeaderDeclarations } from './param-headers'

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

describe('eventHeaders', () => {
  function event(name: string, header: string) {
    return {
      name,
      delivery: ['poll' as const],
      payloadSchema: { type: 'object' },
      inputSchema: {
        type: 'object' as const,
        properties: { key: { type: 'string', 'x-mcp-header': header } },
      },
    }
  }

  const params = { name: 'issues', arguments: { key: 'repo', private: 'secret' } }

  it('対象イベントが宣言した引数だけをヘッダーに含める', async () => {
    const list = vi.fn<EventsClientExtension['list']>().mockResolvedValue({
      events: [event('issues.closed', 'Other'), event('issues', 'Repository')],
    })
    expect(await eventHeaders({ list }, params)).toEqual({ 'Mcp-Param-Repository': 'repo' })
    expect(list).toHaveBeenCalledOnce()
  })

  it('次の呼び出しで対象イベントが一覧から消えていれば以前の宣言を使わない', async () => {
    const list = vi
      .fn<EventsClientExtension['list']>()
      .mockResolvedValueOnce({ events: [event('issues', 'Repository')] })
      .mockResolvedValueOnce({ events: [] })
    const receiver = { list }
    expect(await eventHeaders(receiver, params)).toEqual({ 'Mcp-Param-Repository': 'repo' })
    expect(await eventHeaders(receiver, params)).toEqual({})
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('一覧取得に失敗したら再試行せず元のエラーを返す', async () => {
    const error = new Error('list failed')
    const list = vi.fn<EventsClientExtension['list']>().mockRejectedValue(error)
    await expect(eventHeaders({ list }, params)).rejects.toBe(error)
    expect(list).toHaveBeenCalledOnce()
  })
})
