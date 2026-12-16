import { describe, expect, it } from 'vitest'

import { findParamHeaderMismatch, scanXMcpHeaderDeclarations } from './mcp-param-headers'

const schema = (properties: Record<string, unknown>) => ({ type: 'object', properties })

describe('scanXMcpHeaderDeclarations', () => {
  it('finds declarations on properties reachable through properties', () => {
    const declarations = scanXMcpHeaderDeclarations(
      schema({
        region: { type: 'string', 'x-mcp-header': 'Region' },
        target: schema({ id: { type: 'integer', 'x-mcp-header': 'Target-Id' } }),
      }),
    )
    expect(declarations).toEqual([
      { path: ['region'], headerName: 'Region', type: 'string' },
      { path: ['target', 'id'], headerName: 'Target-Id', type: 'integer' },
    ])
  })

  it('still checks a number-typed declaration', () => {
    expect(
      scanXMcpHeaderDeclarations(schema({ n: { type: 'number', 'x-mcp-header': 'N' } })),
    ).toEqual([{ path: ['n'], headerName: 'N', type: 'number' }])
  })

  it.each([
    [
      'under items',
      schema({ list: { type: 'array', items: { type: 'string', 'x-mcp-header': 'X' } } }),
    ],
    ['on an object', schema({ o: { type: 'object', 'x-mcp-header': 'O' } })],
    ['with a space', schema({ s: { type: 'string', 'x-mcp-header': 'Bad Name' } })],
    [
      'twice, ignoring case',
      schema({
        a: { type: 'string', 'x-mcp-header': 'Same' },
        b: { type: 'string', 'x-mcp-header': 'same' },
      }),
    ],
  ])('gives nothing for a declaration %s', (_case, input) => {
    expect(scanXMcpHeaderDeclarations(input)).toBeUndefined()
  })
})

describe('findParamHeaderMismatch', () => {
  const region = [{ path: ['region'], headerName: 'Region', type: 'string' }]
  const count = [{ path: ['count'], headerName: 'Count', type: 'integer' }]

  it('accepts a matching header and a value the body does not carry', () => {
    expect(
      findParamHeaderMismatch(region, { region: 'eu' }, new Headers({ 'Mcp-Param-Region': 'eu' })),
    ).toBeUndefined()
    expect(findParamHeaderMismatch(region, {}, new Headers())).toBeUndefined()
  })

  it('compares integers by value', () => {
    expect(
      findParamHeaderMismatch(count, { count: 10 }, new Headers({ 'Mcp-Param-Count': '10.0' })),
    ).toBeUndefined()
  })

  it.each([
    ['a missing header', { region: 'eu' }, {}],
    ['a different value', { region: 'eu' }, { 'Mcp-Param-Region': 'us' }],
    ['an invalid Base64 sentinel', { region: 'eu' }, { 'Mcp-Param-Region': '=?base64?***?=' }],
    ['a non-primitive body value', { region: { code: 'eu' } }, { 'Mcp-Param-Region': 'eu' }],
  ])('reports %s', (_case, args, headers) => {
    expect(findParamHeaderMismatch(region, args, new Headers(headers))).toMatchObject({
      header: 'Mcp-Param-Region',
    })
  })
})
