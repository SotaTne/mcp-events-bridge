import { ProtocolError, SdkError, SdkErrorCode } from '@modelcontextprotocol/client'
import { EVENTS_ERROR_CODES, type EventsErrorKind } from './constants'
import type { DeliveryMode } from './schemas'

function kindOf(code: number): EventsErrorKind | undefined {
  return (Object.keys(EVENTS_ERROR_CODES) as EventsErrorKind[]).find(
    (kind) => EVENTS_ERROR_CODES[kind] === code,
  )
}

export class EventsError extends ProtocolError {
  static {
    Object.defineProperty(this, 'mcpBrand', { value: 'mcp.EventsError' })
  }

  constructor(kind: EventsErrorKind, message: string, data?: Record<string, unknown>) {
    super(EVENTS_ERROR_CODES[kind], message, data)
  }

  get kind(): EventsErrorKind {
    return kindOf(this.code)!
  }

  static fromProtocolError(error: ProtocolError): EventsError | undefined {
    const kind = kindOf(error.code)
    if (kind === undefined) return undefined
    const { data } = error
    const objectData =
      typeof data === 'object' && data !== null && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : undefined
    return new EventsError(kind, error.message, objectData)
  }
}

export class NoCompatibleDeliveryModeError extends SdkError {
  static {
    Object.defineProperty(this, 'mcpBrand', {
      value: 'mcp.NoCompatibleDeliveryModeError',
    })
  }

  readonly eventName: string
  readonly offered: readonly DeliveryMode[]
  readonly usable: readonly DeliveryMode[]

  constructor(
    eventName: string,
    offered: readonly DeliveryMode[],
    usable: readonly DeliveryMode[],
  ) {
    super(
      SdkErrorCode.CapabilityNotSupported,
      `No delivery mode fits event type '${eventName}': the server offers ${offered.join(', ')}; this client can use ${usable.length > 0 ? usable.join(', ') : 'none'}`,
      { eventName, offered, usable },
    )
    this.name = 'NoCompatibleDeliveryModeError'
    this.eventName = eventName
    this.offered = offered
    this.usable = usable
  }
}
