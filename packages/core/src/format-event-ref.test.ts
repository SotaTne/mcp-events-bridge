import { describe, expect, it } from 'vitest'
import { formatEventRef } from './format-event-ref'

describe('formatEventRef', () => {
  it('names the tool to call, the event and its id', () => {
    const ref = { id: 'evt_1', name: 'github.push', tool: 'github_events_read_by_id' }
    expect(formatEventRef(ref)).toBe('[mcp-events:github_events_read_by_id] github.push id=evt_1')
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
