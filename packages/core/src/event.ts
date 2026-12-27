export interface Event<T = unknown> {
  name: string
  data: T
  eventId?: string
  timestamp?: string
}

export interface StoredEvent<T = unknown> extends Event<T> {
  /** The ID of the reference this event is read by. `eventId` is the server's ID for the event. */
  refId: string
  receivedAt: string
}
