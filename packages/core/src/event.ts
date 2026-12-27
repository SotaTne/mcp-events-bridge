export interface Event<T = unknown> {
  name: string
  data: T
  eventId?: string
  timestamp?: string
  /** What the server says about the event beside its data. */
  _meta?: Record<string, unknown>
}

export interface StoredEvent<T = unknown> extends Event<T> {
  /** The ID of the reference this event is read by. `eventId` is the server's ID for the event. */
  refId: string
  receivedAt: string
}
