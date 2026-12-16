import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import type { ServerExtension } from '@modelcontextprotocol/server'

export const MODERN = '2026-07-28'
export const LEGACY = '2025-11-25'

export interface Reply {
  result?: Record<string, unknown>
  error?: { code: number; message: string; data?: Record<string, unknown> }
}

export interface PostInit {
  era?: 'modern' | 'legacy'
  headers?: Record<string, string>
}

let nextId = 1

/** Serves `extensions` through a 2.5 `createMcpHandler`, on a fresh `McpServer` per request. */
export function serve(...extensions: ServerExtension[]) {
  const handler = createMcpHandler(
    () => new McpServer({ name: 'events-test', version: '1.0.0' }, { extensions }),
  )

  async function rpc(
    method: string,
    params: Record<string, unknown> = {},
    init: PostInit = {},
  ): Promise<{ status: number; reply: Reply }> {
    const modern = (init.era ?? 'modern') === 'modern'
    const body = {
      jsonrpc: '2.0',
      id: nextId++,
      method,
      params: modern
        ? {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': MODERN,
              'io.modelcontextprotocol/clientInfo': {
                name: 'events-test-client',
                version: '1.0.0',
              },
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          }
        : params,
    }
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(modern && { 'mcp-protocol-version': MODERN, 'mcp-method': method }),
      ...(modern && typeof params.name === 'string' && { 'mcp-name': params.name }),
      ...init.headers,
    }
    const response = await handler.fetch(
      new Request('http://localhost/mcp', { method: 'POST', headers, body: JSON.stringify(body) }),
    )
    const text = await response.text()
    const json = text.startsWith('{')
      ? text
      : text
          .split('\n')
          .find((line) => line.startsWith('data:'))!
          .slice('data:'.length)
    return { status: response.status, reply: JSON.parse(json) as Reply }
  }

  return { rpc }
}
