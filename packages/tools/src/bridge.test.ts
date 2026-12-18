import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createBridgeWithPipe } from './bridge'
import { createSubscriptions } from './subscriptions'

vi.mock('@mcp-events-bridge/pipe', () => ({}))
vi.mock('./subscriptions', () => ({ createSubscriptions: vi.fn() }))

const caller = { principal: 'alice', auth: { clientId: 'app', token: 'token', scopes: [] } }
const input = { name: 'todo.created', arguments: {}, cursor: null }

function setup(mode: 'poll' | 'subscribe' = 'poll') {
  const pipe = { poll: vi.fn(), list: vi.fn(), subscribe: vi.fn() }
  const common = { getPrincipal: () => caller.principal, onError: vi.fn() }
  const close = vi.fn().mockResolvedValue(undefined)
  vi.mocked(createSubscriptions).mockReturnValue({
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    fetch: vi.fn(),
    close,
  })
  const bridge = createBridgeWithPipe(
    pipe,
    mode === 'poll'
      ? { ...common, modes: ['poll'] }
      : { ...common, modes: ['subscribe'], onPublish: vi.fn() },
  )
  return { bridge, pipe, close }
}

beforeEach(() => vi.clearAllMocks())

describe('poll', () => {
  it('skips subscription management in poll-only mode', () => {
    const { bridge } = setup()
    expect(createSubscriptions).not.toHaveBeenCalled()
    expect(bridge.subscribe).toBeUndefined()
    expect(bridge.unsubscribe).toBeUndefined()
    expect(bridge.fetch).toBeUndefined()
  })

  it('forwards input and credentials exactly once without listing or subscribing', async () => {
    const { bridge, pipe } = setup()
    await bridge.poll!(caller, input)
    expect(pipe.poll).toHaveBeenCalledExactlyOnceWith(input, caller.auth)
    expect(pipe.list).not.toHaveBeenCalled()
    expect(pipe.subscribe).not.toHaveBeenCalled()
  })

  it('returns the original poll result', async () => {
    const { bridge, pipe } = setup()
    const page = { events: [], nextCursor: 'next' }
    pipe.poll.mockResolvedValue(page)
    expect(await bridge.poll!(caller, input)).toBe(page)
  })

  it.each([
    ['expired credentials', { ...caller, auth: { ...caller.auth, expiresAt: 0 } }],
    ['an empty principal', { ...caller, principal: '' }],
  ] as const)('rejects %s before calling the pipe', async (_, invalid) => {
    const { bridge, pipe } = setup()
    await expect(bridge.poll!(invalid, input)).rejects.toThrow('Event access unavailable')
    expect(pipe.poll).not.toHaveBeenCalled()
  })

  it('is unavailable in subscribe-only mode', () => {
    expect(setup('subscribe').bridge.poll).toBeUndefined()
  })
})

describe('list', () => {
  it.each([
    ['poll', 'poll'],
    ['subscribe', 'push'],
  ] as const)('limits delivery to the %s mode', async (mode, delivery) => {
    const { bridge, pipe } = setup(mode)
    pipe.list.mockResolvedValue({ events: [{ name: input.name, delivery: ['push', 'poll'] }] })
    expect(await bridge.list(caller)).toEqual({
      events: [{ name: input.name, delivery: [delivery] }],
    })
  })

  it('preserves the cursor when no event on this page supports polling', async () => {
    const { bridge, pipe } = setup()
    pipe.list.mockResolvedValue({
      events: [{ name: input.name, delivery: ['push'] }],
      nextCursor: 'next',
    })
    expect(await bridge.list(caller, { cursor: 'current' })).toEqual({
      events: [],
      nextCursor: 'next',
    })
    expect(pipe.list).toHaveBeenCalledExactlyOnceWith({ cursor: 'current' }, caller.auth)
  })
})

describe('close', () => {
  it('closes active subscription management', async () => {
    const { bridge, close } = setup('subscribe')
    await bridge.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it('rejects subsequent calls before reaching the pipe', async () => {
    const { bridge, pipe } = setup()
    await bridge.close()
    await expect(bridge.poll!(caller, input)).rejects.toThrow('Event access unavailable')
    expect(pipe.poll).not.toHaveBeenCalled()
  })
})
