import type { EventsConnection } from './request'
import type { DeliveryMode, DeliveryStatus, EventOccurrence } from './schemas'

export interface SubscribeOptions {
  name: string
  arguments?: Record<string, unknown>
  delivery?: DeliveryMode
  cursor?: string | null
  maxAgeMs?: number
  onGap?: (cursor: string | null) => void
}

export interface EventSubscription<T = Record<string, unknown>> extends AsyncIterable<
  EventOccurrence & { data: T }
> {
  readonly cursor: string | null
  readonly deliveryMode: DeliveryMode
  readonly deliveryStatus?: DeliveryStatus
  cancel(): Promise<void>
}

export interface Driver {
  start(): Promise<void>
  stop(): Promise<void>
}

export type DeliveryQueue<T> = Pick<
  SubscriptionQueue<T>,
  'push' | 'setCursor' | 'setDeliveryStatus' | 'fail' | 'full'
> &
  Partial<Pick<SubscriptionQueue<T>, 'room' | 'trim'>>

export interface DriverContext<T> {
  readonly subscription: SubscribeOptions
  readonly queue: DeliveryQueue<T>
  readonly connection: EventsConnection
  readonly floor?: number
}

export type Item<T> = EventOccurrence & { data: T }

type Entry<T> = { event: Item<T> } | { cursor: string | null }

const DEDUPE_WINDOW = 1000
const MAX_QUEUED_EVENTS = 1000
const RESUME_QUEUED_EVENTS = MAX_QUEUED_EVENTS / 2

export class SubscriptionQueue<T> implements EventSubscription<T> {
  readonly deliveryMode: DeliveryMode
  #cursor: string | null
  #deliveryStatus: DeliveryStatus | undefined
  readonly #entries: Entry<T>[] = []
  readonly #seen = new Set<string>()
  readonly #waiters: Array<{
    resolve(result: IteratorResult<Item<T>>): void
    reject(error: unknown): void
  }> = []
  #queued = 0
  #room: { readonly promise: Promise<void>; readonly resolve: () => void } | undefined
  #holding = false
  #finish: { error: unknown } | 'end' | undefined
  #closed = false
  #driver: Driver | undefined
  #cancelled: Promise<void> | undefined

  constructor(deliveryMode: DeliveryMode, cursor: string | null) {
    this.deliveryMode = deliveryMode
    this.#cursor = cursor
  }

  get cursor(): string | null {
    return this.#cursor
  }

  get deliveryStatus(): DeliveryStatus | undefined {
    return this.#deliveryStatus
  }

  get full(): boolean {
    return this.#queued >= MAX_QUEUED_EVENTS
  }

  get backlog(): number {
    return this.#entries.length
  }

  room(): Promise<void> {
    if (this.#queued <= RESUME_QUEUED_EVENTS || this.#done()) {
      return Promise.resolve()
    }
    if (this.#room === undefined) {
      let resolve!: () => void
      const promise = new Promise<void>((settle) => {
        resolve = settle
      })
      this.#room = { promise, resolve }
    }
    return this.#room.promise
  }

  run(driver: Driver): Promise<void> {
    this.#driver = driver
    return driver.start()
  }

  push(event: EventOccurrence): boolean {
    if (this.#done() || this.#seen.has(event.eventId)) return false
    this.#seen.add(event.eventId)
    if (this.#seen.size > DEDUPE_WINDOW) {
      this.#seen.delete(this.#seen.values().next().value!)
    }
    const item = event as Item<T>
    const waiter = this.#waiters.shift()
    if (waiter === undefined) {
      this.#entries.push({ event: item })
      this.#queued += 1
      return true
    }
    this.#holding = true
    waiter.resolve({ done: false, value: item })
    return true
  }

  trim(): boolean {
    let dropped = false
    while (this.#queued > MAX_QUEUED_EVENTS) {
      this.#entries.splice(
        this.#entries.findIndex((entry) => 'event' in entry),
        1,
      )
      this.#queued -= 1
      dropped = true
      while (
        this.#entries.length > 1 &&
        'cursor' in this.#entries[0]! &&
        'cursor' in this.#entries[1]!
      ) {
        this.#entries.shift()
      }
    }
    return dropped
  }

  setCursor(cursor: string | null): void {
    if (this.#done()) return
    if (this.#entries.length === 0 && !this.#holding) {
      this.#cursor = cursor
      return
    }
    const last = this.#entries.length - 1
    if (last >= 0 && 'cursor' in this.#entries[last]!) {
      this.#entries[last] = { cursor }
    } else {
      this.#entries.push({ cursor })
    }
  }

  setDeliveryStatus(status: DeliveryStatus): void {
    this.#deliveryStatus = status
  }

  fail(error: unknown): void {
    if (this.#done()) return
    this.#finish = { error }
    this.#settleWaiters()
    this.#releaseRoom()
  }

  end(): void {
    if (this.#done()) return
    this.#finish = 'end'
    this.#settleWaiters()
    this.#releaseRoom()
  }

  cancel(): Promise<void> {
    this.#cancelled ??= (async () => {
      this.#closed = true
      this.#entries.length = 0
      this.#queued = 0
      this.#releaseRoom()
      for (const waiter of this.#waiters.splice(0)) {
        waiter.resolve({ done: true, value: undefined })
      }
      await this.#driver?.stop()
    })()
    return this.#cancelled
  }

  [Symbol.asyncIterator](): AsyncIterator<Item<T>> {
    return {
      next: () => this.#next(),
      return: async () => {
        await this.cancel()
        return { done: true, value: undefined }
      },
    }
  }

  #done(): boolean {
    return this.#closed || this.#finish !== undefined
  }

  #next(): Promise<IteratorResult<Item<T>>> {
    this.#holding = false
    let entry = this.#entries.shift()
    while (entry !== undefined && 'cursor' in entry) {
      this.#cursor = entry.cursor
      entry = this.#entries.shift()
    }
    if (entry !== undefined) {
      this.#holding = true
      this.#queued -= 1
      if (this.#queued <= RESUME_QUEUED_EVENTS) this.#releaseRoom()
      return Promise.resolve({ done: false, value: entry.event })
    }
    if (this.#closed) return Promise.resolve({ done: true, value: undefined })
    if (this.#finish !== undefined) return this.#deliverFinish()
    return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }))
  }

  #releaseRoom(): void {
    const room = this.#room
    this.#room = undefined
    room?.resolve()
  }

  #settleWaiters(): void {
    const waiter = this.#waiters.shift()
    if (waiter === undefined) return
    this.#deliverFinish().then(waiter.resolve, waiter.reject)
    for (const rest of this.#waiters.splice(0)) {
      rest.resolve({ done: true, value: undefined })
    }
  }

  #deliverFinish(): Promise<IteratorResult<Item<T>>> {
    const finish = this.#finish
    this.#closed = true
    return finish === 'end' || finish === undefined
      ? Promise.resolve({ done: true, value: undefined })
      : Promise.reject(finish.error)
  }
}
