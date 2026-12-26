import { describe, expect, it } from 'vitest'
import { createEventKeeper, formatEventRef } from '../src/index'

describe('formatEventRef', () => {
  it('reflects configured toolName and formats references accurately', async () => {
    const keeper = createEventKeeper({ toolName: 'github_events_read_by_id' })
    expect(keeper.toolName).toBe('github_events_read_by_id')

    const ref = await keeper.keep({
      name: 'github.push',
      data: { repo: 'example/repo' },
    })

    expect(ref.tool).toBe('github_events_read_by_id')
    expect(formatEventRef(ref)).toBe(
      `[mcp-events:github_events_read_by_id] github.push id=${ref.id}`,
    )
  })

  it('throws TypeError for an EventRef with an unsafe id, name or tool', () => {
    expect(() =>
      formatEventRef({ id: 'evt 1', name: 'github.push', tool: 'test_events_read_by_id' }),
    ).toThrow(TypeError)
    expect(() =>
      formatEventRef({ id: 'evt_1', name: 'bad name', tool: 'test_events_read_by_id' }),
    ).toThrow(TypeError)
    expect(() => formatEventRef({ id: 'evt_1', name: 'github.push', tool: 'bad tool' })).toThrow(
      TypeError,
    )
  })
})
