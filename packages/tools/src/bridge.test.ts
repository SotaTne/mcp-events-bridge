import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { expect, it, vi } from 'vitest'
import { createEventsBridge } from './bridge'
import { createSubscriptions } from './subscriptions'

const pipe = vi.hoisted(() => ({ poll: vi.fn(), list: vi.fn(), subscribe: vi.fn() }))
vi.mock('@mcp-events-bridge/pipe', () => ({ createEventPipe: () => pipe }))
vi.mock('./subscriptions', () => ({ createSubscriptions: vi.fn() }))

it('forwards poll once and rejects expired or closed calls before reaching the pipe', async () => {
  const getPrincipal = () => 'alice'
  const bridge = createEventsBridge({
    events: new EventsExtension({ getPrincipal }),
    getPrincipal,
    modes: ['poll'],
    onError: vi.fn(),
  })
  expect(createSubscriptions).not.toHaveBeenCalled()
  const auth = { clientId: 'app', token: 'token', scopes: [] }
  const caller = { principal: 'alice', auth }
  const input = { name: 'todo.created', arguments: {}, cursor: null }
  const page = { events: [], nextCursor: 'next' }
  pipe.poll.mockResolvedValue(page)
  expect(await bridge.poll!(caller, input)).toBe(page)
  expect(pipe.poll).toHaveBeenCalledWith(input, auth)
  await expect(
    bridge.poll!({ ...caller, auth: { ...auth, expiresAt: 0 } }, input),
  ).rejects.toThrow()
  await bridge.close()
  await expect(bridge.poll!(caller, input)).rejects.toThrow()
  expect(pipe.poll).toHaveBeenCalledTimes(1)
  expect(pipe.list).not.toHaveBeenCalled()
  expect(pipe.subscribe).not.toHaveBeenCalled()
})
