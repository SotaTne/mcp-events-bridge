import { describe, expect, it } from 'vitest'
import { createBridge, formatEventRef } from '../src/index'

describe('formatEventRef', () => {
  it('reflects configured toolName and formats references accurately', async () => {
    const bridge = createBridge({ toolName: 'github_events_fetch' })
    expect(bridge.toolName).toBe('github_events_fetch')

    const ref = await bridge.publish({
      name: 'github.push',
      data: { repo: 'example/repo' },
    })

    expect(ref.tool).toBe('github_events_fetch')
    expect(formatEventRef(ref)).toBe(`[mcp-events:github_events_fetch] github.push id=${ref.id}`)
  })

  it('throws TypeError for an EventRef with an unsafe id, name or tool', () => {
    expect(() =>
      formatEventRef({ id: 'evt 1', name: 'github.push', tool: 'test_events_fetch' }),
    ).toThrow(TypeError)
    expect(() =>
      formatEventRef({ id: 'evt_1', name: 'bad name', tool: 'test_events_fetch' }),
    ).toThrow(TypeError)
    expect(() => formatEventRef({ id: 'evt_1', name: 'github.push', tool: 'bad tool' })).toThrow(
      TypeError,
    )
  })
})
