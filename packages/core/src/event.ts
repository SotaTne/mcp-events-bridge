export interface Event<T = unknown> {
  name: string
  data: T
  eventId?: string
  timestamp?: string
}

export interface StoredEvent<T = unknown> extends Event<T> {
  id: string
  receivedAt: string
}
