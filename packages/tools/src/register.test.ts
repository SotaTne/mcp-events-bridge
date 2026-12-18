import type { McpServer } from '@modelcontextprotocol/server'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { createEventsBridge } from './bridge'
import { registerEventsTools } from './register'

const pipe = vi.hoisted(() => ({ list: vi.fn(), poll: vi.fn(), subscribe: vi.fn() }))
vi.mock('@mcp-events-bridge/pipe', () => ({ createEventPipe: () => pipe }))

it('registers on a minimal host without starting any pipe operations', async () => {
  const getPrincipal = vi.fn(() => 'alice')
  const bridge = createEventsBridge({
    events: new EventsExtension({ getPrincipal }),
    getPrincipal,
    onPublish: vi.fn(),
    onError: vi.fn(),
  })
  const registerTool = vi.fn<McpServer['registerTool']>()
  const handles = registerEventsTools({ registerTool }, bridge)
  expect(registerTool.mock.calls.map(([name]) => name)).toEqual([
    'events_list',
    'events_poll',
    'events_subscribe',
    'events_unsubscribe',
    'events_fetch',
  ])
  expect(handles).toHaveLength(5)
  expect(getPrincipal).not.toHaveBeenCalled()
  for (const operation of Object.values(pipe)) expect(operation).not.toHaveBeenCalled()
  await bridge.close()
})
