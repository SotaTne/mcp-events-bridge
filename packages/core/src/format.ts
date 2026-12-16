import type { EventRef } from './event-ref'
import { assertValidEventName, assertValidRefId, assertValidToolName } from './validation'

export function formatEventRef(ref: EventRef): string {
  assertValidToolName(ref.tool)
  assertValidEventName(ref.name)
  assertValidRefId(ref.id)
  return `[mcp-events:${ref.tool}] ${ref.name} id=${ref.id}`
}
