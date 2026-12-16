import type { StoredEvent } from './event'

export interface EventStore {
  put(id: string, event: StoredEvent): Promise<void>
  get(id: string): Promise<StoredEvent | null>
}
