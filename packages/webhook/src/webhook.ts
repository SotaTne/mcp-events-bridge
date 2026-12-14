import { ProtocolError, SdkError, SdkErrorCode } from '@modelcontextprotocol/client'
import { canonicalJson } from './canonical-json'
import { EVENTS_SUBSCRIBE_METHOD, EVENTS_UNSUBSCRIBE_METHOD } from './constants'
import type { WebhookReceiver, WebhookSink } from './receiver'
import { DriverLoop, jitteredDelay, MAX_TIMER_DELAY_MS, reportGap, retryAfterOf } from './recovery'
import type { EventsConnection, ParamMirror } from './request'
import {
  type DeliveryStatus,
  type EventOccurrence,
  type SubscribeEventsResult,
  SubscribeEventsResultSchema,
  UnsubscribeEventsResultSchema,
} from './schemas'
import { generateWebhookSecret, parseWebhookSecret } from './signature'
import type { DeliveryQueue, Driver, DriverContext } from './subscription'

const REFRESH_AT = 0.75

export interface WebhookOptions {
  url: string
  secretProvider?: () => string
}

function sameEnd(body: ProtocolError, error: unknown): boolean {
  return (
    error instanceof ProtocolError &&
    body.code === error.code &&
    body.message === error.message &&
    canonicalJson(body.data ?? null) === canonicalJson(error.data ?? null)
  )
}

export class WebhookSubscriptions {
  readonly #webhook: WebhookOptions
  readonly #receiver: WebhookReceiver
  readonly #floorMs: number
  readonly #open = new Map<string, SharedWebhook>()
  readonly #stopping = new Map<string, Promise<void>>()

  constructor(webhook: WebhookOptions, receiver: WebhookReceiver, floorMs: number) {
    this.#webhook = webhook
    this.#receiver = receiver
    this.#floorMs = floorMs
  }

  driver<T>(context: DriverContext<T>): Driver {
    const key = canonicalJson([context.subscription.name, context.subscription.arguments ?? {}])
    let shared = this.#open.get(key)
    if (shared === undefined) {
      const after = this.#stopping.get(key) ?? Promise.resolve()
      const opened = new SharedWebhook(
        context,
        this.#webhook,
        this.#receiver,
        this.#floorMs,
        after,
        (stopping) => {
          if (this.#open.get(key) !== opened) return
          this.#open.delete(key)
          if (stopping === undefined) return
          this.#stopping.set(key, stopping)
          void stopping.then(() => {
            if (this.#stopping.get(key) === stopping) {
              this.#stopping.delete(key)
            }
          })
        },
      )
      this.#open.set(key, opened)
      shared = opened
    }
    return shared.join(context)
  }
}

class SharedWebhook {
  readonly #members = new Set<DriverContext<unknown>>()
  readonly #connection: EventsConnection
  readonly #driver: WebhookDriver
  readonly #after: Promise<void>
  readonly #close: (stopping?: Promise<void>) => void
  #cursor: string | null
  #deliveryStatus: DeliveryStatus | undefined
  #started: Promise<void> | undefined
  readonly #dropping = new Set<DriverContext<unknown>>()

  constructor(
    first: DriverContext<unknown>,
    webhook: WebhookOptions,
    receiver: WebhookReceiver,
    floorMs: number,
    after: Promise<void>,
    close: (stopping?: Promise<void>) => void,
  ) {
    const { connection, subscription } = first
    const members = this.#members
    this.#connection = connection
    this.#after = after
    this.#close = close
    this.#cursor = subscription.cursor ?? null
    const queue: DeliveryQueue<unknown> = {
      push: (event) => {
        let taken = false
        for (const member of members) {
          taken = this.#deliver(member, event) || taken
        }
        return taken
      },
      setCursor: (cursor) => {
        this.#cursor = cursor
        for (const member of members) member.queue.setCursor(cursor)
      },
      setDeliveryStatus: (status) => {
        this.#deliveryStatus = status
        for (const member of members) member.queue.setDeliveryStatus(status)
      },
      fail: (error) => {
        close()
        for (const member of members) member.queue.fail(error)
      },
      get full() {
        return members.size > 0 && [...members].every((member) => member.queue.full)
      },
      room: () =>
        Promise.race([...members].map((member) => member.queue.room?.() ?? Promise.resolve())),
    }
    const onGap = (cursor: string | null): void => {
      for (const member of members) {
        reportGap(member.subscription, connection, cursor)
      }
    }
    const context = {
      subscription: { ...subscription, onGap },
      queue,
      connection,
      ...(first.floor !== undefined && { floor: first.floor }),
    }
    this.#driver = new WebhookDriver(context, webhook, receiver, floorMs)
  }

  #deliver(member: DriverContext<unknown>, event: EventOccurrence): boolean {
    const taken = member.queue.push(event)
    if (member.queue.trim?.() !== true || this.#dropping.has(member)) {
      return taken
    }
    this.#dropping.add(member)
    reportGap(member.subscription, this.#connection, event.cursor ?? null)
    void member.queue.room?.().then(() => {
      this.#dropping.delete(member)
    })
    return taken
  }

  join(context: DriverContext<unknown>): Driver {
    const late = this.#members.size > 0
    const from = this.#cursor
    this.#members.add(context)
    return {
      start: async () => {
        this.#started ??= this.#after.then(() => this.#driver.start())
        await this.#started
        if (!late) return
        const own = context.subscription.cursor ?? null
        if (own !== null && own !== from) {
          reportGap(context.subscription, this.#connection, this.#cursor)
        }
        context.queue.setCursor(this.#cursor)
        if (this.#deliveryStatus !== undefined) {
          context.queue.setDeliveryStatus(this.#deliveryStatus)
        }
      },
      stop: async () => {
        if (!this.#members.delete(context) || this.#members.size > 0) return
        const stopping = this.#driver.stop()
        this.#close(stopping.catch(() => {}))
        await stopping
      },
    }
  }
}

class WebhookDriver implements Driver {
  readonly #context: DriverContext<unknown>
  readonly #loop: DriverLoop<unknown>
  readonly #receiver: WebhookReceiver
  readonly #floorMs: number
  readonly #url: string
  readonly #secret: string
  readonly #mirror: ParamMirror
  readonly #sink: WebhookSink
  #id: string | undefined
  #live = false
  #withdrawPending: (() => void) | undefined
  #terminated: ProtocolError | undefined
  #recovered: unknown
  #attempt = 0
  #grantEnds: number | undefined
  #serverEnded = false
  #refusing = false

  constructor(
    context: DriverContext<unknown>,
    webhook: WebhookOptions,
    receiver: WebhookReceiver,
    floorMs: number,
  ) {
    const secret = webhook.secretProvider?.() ?? generateWebhookSecret()
    if (parseWebhookSecret(secret) === undefined) {
      throw new TypeError(
        'webhook.secretProvider must return a Standard Webhooks secret: whsec_ and base64 of 24 to 64 bytes',
      )
    }
    const { name, arguments: args } = context.subscription
    this.#context = context
    this.#loop = new DriverLoop(context, 'webhook')
    this.#receiver = receiver
    this.#floorMs = floorMs
    this.#url = webhook.url
    this.#secret = secret
    this.#mirror = { name, ...(args !== undefined && { arguments: args }) }
    this.#sink = {
      refuses: () => {
        if (!context.queue.full) return false
        if (this.#loop.cursor === null && !this.#refusing) {
          this.#refusing = true
          reportGap(context.subscription, context.connection, null)
          void context.queue.room?.().then(() => {
            this.#refusing = false
          })
        }
        return true
      },
      event: (occurrence) => {
        if (this.#loop.ended) return
        context.queue.push(occurrence)
        this.#loop.setCursor(occurrence.cursor ?? null)
      },
      gap: (cursor) => {
        if (this.#loop.ended) return
        if (cursor !== null) {
          reportGap(context.subscription, context.connection, cursor)
        }
        this.#loop.setCursor(cursor)
      },
      terminated: (error) => {
        if (this.#loop.ended) return
        this.#terminated = error
        if (sameEnd(error, this.#recovered)) this.#takeTerminated()
        else this.#loop.wake()
      },
    }
  }

  start(): Promise<void> {
    if (this.#receiver.holds(this.#secret)) {
      return Promise.reject(
        new TypeError(
          'webhook.secretProvider must return a secret no other open subscription uses',
        ),
      )
    }
    this.#withdrawPending = this.#receiver.registerPending(this.#secret, (id) => this.#bind(id))
    return this.#loop.start(() => this.#run(), {
      closed: () => {
        this.#live = false
        this.#release()
      },
    })
  }

  stop(): Promise<void> {
    return this.#loop.stop(async () => {
      if (this.#live) await this.#unsubscribe().catch(() => {})
      this.#release()
    })
  }

  async #run(): Promise<void> {
    const loop = this.#loop
    try {
      while (!loop.ended) {
        let error = await this.#subscribeAndRefresh()
        while (!loop.ended) {
          this.#recovered = error
          await loop.recover(error)
          let terminated = this.#takeTerminated()
          if (terminated === undefined) {
            await loop.sleep(retryAfterOf(error) ?? jitteredDelay(this.#attempt++))
            terminated = this.#takeTerminated()
          }
          if (terminated === undefined) break
          error = terminated
        }
      }
    } catch (error) {
      this.#live = false
      this.#release()
      throw error
    }
  }

  async #subscribeAndRefresh(): Promise<unknown> {
    const loop = this.#loop
    while (!loop.ended) {
      const sentAt = Date.now()
      const previousEnd = this.#recovered
      let result: SubscribeEventsResult
      try {
        result = await this.#subscribe()
      } catch (error) {
        if (this.#terminated !== undefined && sameEnd(this.#terminated, previousEnd)) {
          this.#takeTerminated()
        }
        return error
      }
      if (loop.ended) break
      const expiresAt = result.refreshBefore === null ? undefined : Date.parse(result.refreshBefore)
      if (Number.isNaN(expiresAt)) {
        return new SdkError(
          SdkErrorCode.InvalidResult,
          `Invalid refreshBefore: ${result.refreshBefore}`,
        )
      }
      const lapsed =
        this.#serverEnded || (this.#grantEnds !== undefined && sentAt >= this.#grantEnds)
      if (lapsed && !this.#refusing) loop.lapsed()
      this.#serverEnded = false
      this.#grantEnds = expiresAt !== undefined && expiresAt > Date.now() ? expiresAt : undefined
      this.#accept(result)
      if (this.#terminated === undefined) {
        await loop.sleep(
          expiresAt === undefined ? MAX_TIMER_DELAY_MS : this.#refreshDelay(expiresAt - Date.now()),
        )
      }
      const terminated = this.#takeTerminated()
      if (terminated !== undefined) return terminated
    }
    return undefined
  }

  #takeTerminated(): ProtocolError | undefined {
    const terminated = this.#terminated
    if (terminated === undefined) return undefined
    this.#terminated = undefined
    this.#live = false
    this.#serverEnded = true
    return sameEnd(terminated, this.#recovered) ? undefined : terminated
  }

  #refreshDelay(remainingMs: number): number {
    const delay = Math.max(this.#floorMs, REFRESH_AT * remainingMs)
    return remainingMs > 0 && delay >= remainingMs ? REFRESH_AT * remainingMs : delay
  }

  #subscribe(): Promise<SubscribeEventsResult> {
    const loop = this.#loop
    const { maxAgeMs } = loop
    const params = {
      ...this.#mirror,
      delivery: { mode: 'webhook' as const, url: this.#url, secret: this.#secret },
      cursor: loop.cursor,
      ...(maxAgeMs !== undefined && { maxAgeMs }),
    }
    this.#recovered = undefined
    return this.#context.connection.request(
      EVENTS_SUBSCRIBE_METHOD,
      params,
      SubscribeEventsResultSchema,
      this.#mirror,
      { signal: loop.signal },
    )
  }

  #unsubscribe(): Promise<unknown> {
    const params = { ...this.#mirror, delivery: { url: this.#url } }
    return this.#context.connection.request(
      EVENTS_UNSUBSCRIBE_METHOD,
      params,
      UnsubscribeEventsResultSchema,
      this.#mirror,
    )
  }

  #accept(result: SubscribeEventsResult): void {
    const loop = this.#loop
    const cursor = result.cursor ?? null
    this.#attempt = 0
    this.#live = true
    this.#bind(result.id)
    this.#withdrawPending?.()
    if (result.deliveryStatus !== undefined) {
      this.#context.queue.setDeliveryStatus(result.deliveryStatus)
    }
    loop.succeeded(cursor, result.truncated === true)
    loop.setCursor(cursor)
    loop.subscribed()
  }

  #bind(id: string): void {
    this.#id = id
    this.#receiver.bind(id, this.#secret, this.#sink)
  }

  #release(): void {
    this.#withdrawPending?.()
    if (this.#id !== undefined) this.#receiver.forget(this.#id, this.#sink)
    this.#id = undefined
  }
}
