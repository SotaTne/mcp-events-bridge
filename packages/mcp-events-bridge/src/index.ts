export type {
  Bridge,
  BridgeOptions,
  Event,
  EventRef,
  EventStore,
  MemoryStoreOptions,
  StoredEvent,
} from '@mcp-events-bridge/core'
export {
  createMemoryStore,
  DEFAULT_MAX_ENTRIES,
  DEFAULT_TOOL_NAME,
  formatEventRef,
} from '@mcp-events-bridge/core'
export { EVENTS_FETCH_DESCRIPTION, registerTools } from '@mcp-events-bridge/tools'
export type { McpBridge } from './create-bridge'
export { createBridge } from './create-bridge'
