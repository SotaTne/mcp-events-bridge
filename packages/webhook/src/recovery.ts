import {
  isJSONRPCErrorResponse,
  OAuthClientFlowError,
  OAuthError,
  OAuthErrorCode,
  ProtocolError,
  ProtocolErrorCode,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  UnauthorizedError,
} from '@modelcontextprotocol/client'
import { HEADER_MISMATCH_ERROR_CODE } from './constants'
import { EventsError, NoCompatibleDeliveryModeError } from './errors'
import type { EventsConnection } from './request'
import type { DeliveryMode } from './schemas'
import type { DriverContext, SubscribeOptions } from './subscription'

export const MAX_TIMER_DELAY_MS = 2_147_483_647
const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 30_000
const RETRY_REPORT_INTERVAL_MS = 60_000
const FINAL_CODES: ReadonlySet<number> = new Set([
  ProtocolErrorCode.MethodNotFound,
  ProtocolErrorCode.InvalidParams,
])

const TRANSIENT_OAUTH_CODES: ReadonlySet<string> = new Set([
  OAuthErrorCode.ServerError,
  OAuthErrorCode.TemporarilyUnavailable,
  OAuthErrorCode.TooManyRequests,
])

const AUTH_SEAM = Symbol.for('mcp.authSeamEscape')

function isAuthSeamEscape(error: unknown): boolean {
  return (
    ((typeof error === 'object' && error !== null) || typeof error === 'function') &&
    (error as Record<symbol, unknown>)[AUTH_SEAM] === true
  )
}

function isFinalAuthFailure(error: unknown): boolean {
  if (
    error instanceof UnauthorizedError ||
    error instanceof SdkError ||
    error instanceof OAuthClientFlowError
  ) {
    return true
  }
  return error instanceof OAuthError && !TRANSIENT_OAUTH_CODES.has(error.code)
}

function isHttpMethodNotFound(error: unknown): boolean {
  if (
    !(error instanceof SdkHttpError) ||
    error.status !== 404 ||
    typeof error.data.text !== 'string'
  ) {
    return false
  }
  let body: unknown
  try {
    body = JSON.parse(error.data.text)
  } catch {
    return false
  }
  return isJSONRPCErrorResponse(body) && body.error.code === ProtocolErrorCode.MethodNotFound
}

export function endsSubscription(error: unknown): boolean {
  return (
    (isAuthSeamEscape(error) && isFinalAuthFailure(error)) ||
    (error instanceof ProtocolError && FINAL_CODES.has(error.code)) ||
    isHttpMethodNotFound(error)
  )
}

export function refusesSubscription(error: unknown): boolean {
  if (isAuthSeamEscape(error) || endsSubscription(error)) return true
  if (error instanceof SdkHttpError) {
    return !(error.status >= 500 || error.status === 429)
  }
  return (
    (error instanceof EventsError && !isVerificationLimit(error)) ||
    error instanceof SdkError ||
    isHeaderMismatch(error)
  )
}

export function isVerificationLimit(error: unknown): boolean {
  return (
    error instanceof EventsError &&
    error.kind === 'resourceExhausted' &&
    (error.data as { limit?: unknown } | undefined)?.limit === 'verification'
  )
}

export function retryAfterOf(error: unknown): number | undefined {
  if (!isVerificationLimit(error)) return undefined
  const retryAfterMs = ((error as EventsError).data as { retryAfterMs?: unknown }).retryAfterMs
  return typeof retryAfterMs === 'number' && retryAfterMs >= 0 ? retryAfterMs : undefined
}

export function isHeaderMismatch(error: unknown): boolean {
  return error instanceof ProtocolError && error.code === HEADER_MISMATCH_ERROR_CODE
}

export function closedError(cause?: unknown): SdkError {
  return new SdkError(
    SdkErrorCode.ConnectionClosed,
    'Connection closed',
    undefined,
    cause === undefined ? undefined : { cause },
  )
}

export function connectionClosed(
  connection: EventsConnection,
  error: unknown,
): SdkError | undefined {
  if (error instanceof SdkError && error.code === SdkErrorCode.ConnectionClosed) {
    return error
  }
  const notConnected = error instanceof SdkError && error.code === SdkErrorCode.NotConnected
  if (!notConnected && connection.client.transport !== undefined) {
    return undefined
  }
  return closedError(error)
}

export function isSchemaChange(error: unknown): boolean {
  return (
    error instanceof EventsError &&
    error.kind === 'unsupported' &&
    (error.data as { reason?: unknown } | undefined)?.reason === 'schema_changed'
  )
}

export function isModeRefusal(error: unknown): boolean {
  return (
    error instanceof EventsError &&
    error.kind === 'unsupported' &&
    (error.data as { feature?: unknown } | undefined)?.feature === 'deliveryMode'
  )
}

export function recoveryFor(error: unknown): 'relist' | 'mismatch' | 'fail' | 'retry' {
  if (endsSubscription(error)) return 'fail'
  if (isHeaderMismatch(error)) return 'mismatch'
  if (!(error instanceof EventsError) || isVerificationLimit(error)) {
    return 'retry'
  }
  return error.kind === 'notFound' || isSchemaChange(error) ? 'relist' : 'fail'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function reportGap(
  subscription: SubscribeOptions,
  connection: EventsConnection,
  cursor: string | null,
): void {
  try {
    subscription.onGap?.(cursor)
  } catch (error) {
    connection.report(error)
  }
}

export function floorOf({ cursor, maxAgeMs }: SubscribeOptions): number | undefined {
  return cursor === undefined || cursor === null || maxAgeMs === undefined
    ? undefined
    : Date.now() - maxAgeMs
}

export async function requireOffered(
  connection: EventsConnection,
  name: string,
  mode: DeliveryMode,
  signal: AbortSignal,
): Promise<void> {
  try {
    await connection.list(undefined, { signal })
  } catch (error) {
    throw connectionClosed(connection, error) ?? error
  }
  const descriptor = connection.descriptor(name)
  if (descriptor === undefined) {
    throw new EventsError('notFound', 'Event type not found', { kind: 'event' })
  }
  if (!descriptor.delivery.includes(mode)) {
    throw new NoCompatibleDeliveryModeError(name, descriptor.delivery, [mode])
  }
}

export async function stillOffered(
  connection: EventsConnection,
  name: string,
  mode: DeliveryMode,
  signal: AbortSignal,
): Promise<boolean | undefined> {
  try {
    await connection.list(undefined, { signal })
  } catch (error) {
    if (endsSubscription(error)) throw error
    return undefined
  }
  return connection.descriptor(name)?.delivery.includes(mode) === true
}

export function jitteredDelay(attempt: number): number {
  return Math.random() * Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt)
}

export interface LoopHooks {
  interrupt?: () => void
  closed?: () => void
}

export class DriverLoop<T> {
  readonly #context: DriverContext<T>
  readonly #mode: DeliveryMode
  readonly #abort = new AbortController()
  #cursor: string | null
  readonly #floor: number | undefined
  #first = true
  #schemaChanged = false
  #notFound = false
  #reset = false
  #stopped = false
  #closed = false
  #settle: { resolve(): void; reject(error: unknown): void } = {
    resolve: () => {},
    reject: () => {},
  }
  #hooks: LoopHooks = {}
  #wake: (() => void) | undefined
  #running: Promise<void> = Promise.resolve()
  #retried = 0
  #lastRetried: unknown
  #reportedAt: number | undefined
  #report: ReturnType<typeof setTimeout> | undefined

  constructor(context: DriverContext<T>, mode: DeliveryMode) {
    this.#context = context
    this.#mode = mode
    this.#cursor = context.subscription.cursor ?? null
    this.#floor = context.floor
  }

  get cursor(): string | null {
    return this.#cursor
  }

  get maxAgeMs(): number | undefined {
    return this.#floor === undefined ? undefined : Math.max(0, Date.now() - this.#floor)
  }

  get first(): boolean {
    return this.#first
  }

  get signal(): AbortSignal {
    return this.#abort.signal
  }

  get ended(): boolean {
    return this.#stopped || this.#closed
  }

  start(run: () => Promise<void>, hooks: LoopHooks = {}): Promise<void> {
    const first = new Promise<void>((resolve, reject) => {
      this.#settle = { resolve, reject }
    })
    this.#hooks = hooks
    const removeCloseListener = this.#context.connection.onClose(() => {
      this.#closed = true
      this.#interrupt()
      hooks.closed?.()
      this.#fail(closedError())
    })
    this.#running = run()
      .then(
        () => this.#settle.resolve(),
        (error: unknown) => this.#fail(error),
      )
      .finally(removeCloseListener)
    return first
  }

  async stop(cleanup?: () => Promise<void>): Promise<void> {
    this.#stopped = true
    this.#abort.abort()
    this.#interrupt()
    clearTimeout(this.#report)
    await cleanup?.()
    await this.#running
  }

  subscribed(): void {
    this.#first = false
    this.#settle.resolve()
  }

  succeeded(cursor: string | null, truncated: boolean): void {
    const reset = this.#reset
    this.#schemaChanged = false
    this.#notFound = false
    this.#reset = false
    if (reset || (truncated && cursor !== null)) {
      reportGap(this.#context.subscription, this.#context.connection, cursor)
    }
  }

  setCursor(cursor: string | null): void {
    this.#cursor = cursor
    this.#context.queue.setCursor(cursor)
  }

  lapsed(): void {
    if (this.#cursor === null) this.#reset = true
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.ended) {
        resolve()
        return
      }
      const wake = (): void => {
        clearTimeout(timer)
        this.#wake = undefined
        resolve()
      }
      const timer = setTimeout(wake, Math.min(ms, MAX_TIMER_DELAY_MS))
      this.#wake = wake
    })
  }

  wake(): void {
    this.#wake?.()
  }

  async room(): Promise<void> {
    const { queue, subscription, connection } = this.#context
    if (!queue.full || this.ended) return
    if (this.#cursor === null) reportGap(subscription, connection, null)
    await queue.room?.()
  }

  retried(error: unknown): void {
    this.#retrying(error)
  }

  async recover(error: unknown): Promise<'restarted' | 'retry'> {
    const { connection, subscription } = this.#context
    const closed = connectionClosed(connection, error)
    if (closed !== undefined) throw closed
    if (this.#first) {
      if (isSchemaChange(error) && this.#cursor !== null) {
        try {
          await requireOffered(connection, subscription.name, this.#mode, this.#abort.signal)
        } catch (listError) {
          if (refusesSubscription(listError)) throw listError
          this.#restartFromNow()
          this.subscribed()
          this.#retrying(listError)
          return 'retry'
        }
        this.#restartFromNow()
        return 'restarted'
      }
      if (refusesSubscription(error)) throw error
      this.subscribed()
      this.#retrying(error)
      return 'retry'
    }
    const recovery = recoveryFor(error)
    if (recovery === 'retry') {
      this.#retrying(error)
      return 'retry'
    }
    if (recovery !== 'relist') throw error
    const offered = await stillOffered(
      connection,
      subscription.name,
      this.#mode,
      this.#abort.signal,
    )
    if (offered === false) throw error
    if (isSchemaChange(error)) this.#schemaChange()
    else if (offered) this.#notFoundWhileOffered(error)
    return 'retry'
  }

  #restartFromNow(): void {
    this.#cursor = null
    this.#reset = true
  }

  #notFoundWhileOffered(error: unknown): void {
    if (this.#notFound) throw error
    this.#notFound = true
    this.#retrying(error)
  }

  #schemaChange(): void {
    if (this.#schemaChanged && this.#cursor !== null) this.#restartFromNow()
    this.#schemaChanged = true
  }

  #retrying(error: unknown): void {
    if (this.ended) return
    const now = Date.now()
    if (
      this.#report === undefined &&
      (this.#reportedAt === undefined || now - this.#reportedAt >= RETRY_REPORT_INTERVAL_MS)
    ) {
      this.#reportedAt = now
      this.#context.connection.report(
        new Error(`${this.#subject()} failed and is retried: ${messageOf(error)}`, {
          cause: error,
        }),
      )
      return
    }
    this.#retried += 1
    this.#lastRetried = error
    this.#report ??= setTimeout(
      () => this.#reportRetried(),
      this.#reportedAt! + RETRY_REPORT_INTERVAL_MS - now,
    )
  }

  #reportRetried(): void {
    const retried = this.#retried
    const latest = this.#lastRetried
    this.#report = undefined
    this.#reportedAt = Date.now()
    this.#retried = 0
    this.#lastRetried = undefined
    const failures = retried === 1 ? 'failure' : 'failures'
    this.#context.connection.report(
      new Error(
        `${this.#subject()}: ${retried} more retried ${failures} since the last report, the latest: ${messageOf(latest)}`,
        { cause: latest },
      ),
    )
  }

  #subject(): string {
    return `${this.#mode} subscription to '${this.#context.subscription.name}'`
  }

  #interrupt(): void {
    this.#wake?.()
    this.#hooks.interrupt?.()
  }

  #fail(error: unknown): void {
    clearTimeout(this.#report)
    this.#settle.reject(error)
    this.#context.queue.fail(error)
  }
}
