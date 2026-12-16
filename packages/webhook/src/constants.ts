export const EVENTS_EXTENSION_ID = 'io.modelcontextprotocol/events'
export const EVENTS_LIST_METHOD = 'events/list'
export const EVENTS_POLL_METHOD = 'events/poll'
export const EVENTS_STREAM_METHOD = 'events/stream'
export const EVENTS_SUBSCRIBE_METHOD = 'events/subscribe'
export const EVENTS_UNSUBSCRIBE_METHOD = 'events/unsubscribe'
export const EVENTS_ACTIVE_NOTIFICATION = 'notifications/events/active'
export const EVENTS_EVENT_NOTIFICATION = 'notifications/events/event'
export const EVENTS_HEARTBEAT_NOTIFICATION = 'notifications/events/heartbeat'
export const EVENTS_ERROR_NOTIFICATION = 'notifications/events/error'
export const EVENTS_TERMINATED_NOTIFICATION = 'notifications/events/terminated'
export const WEBHOOK_SUBSCRIPTION_ID_HEADER = 'X-MCP-Subscription-Id'
export const HEADER_MISMATCH_ERROR_CODE = -32020

export const DELIVERY_MODES = ['poll', 'push', 'webhook'] as const

export const DELIVERY_ERROR_CATEGORIES = [
  'connection_refused',
  'timeout',
  'tls_error',
  'http_4xx',
  'http_5xx',
  'challenge_failed',
] as const

export type EventsErrorKind =
  | 'invalidParams'
  | 'notFound'
  | 'forbidden'
  | 'resourceExhausted'
  | 'unsupported'
  | 'callbackEndpointError'

export const EVENTS_ERROR_CODES: Readonly<Record<EventsErrorKind, number>> = {
  invalidParams: -32_602,
  notFound: -32_023,
  forbidden: -32_024,
  resourceExhausted: -32_025,
  unsupported: -32_026,
  callbackEndpointError: -32_027,
}
