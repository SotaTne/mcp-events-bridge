import * as z from 'zod/v4'
import { DELIVERY_ERROR_CATEGORIES, DELIVERY_MODES, EVENTS_EXTENSION_ID } from './constants'

const meta = z.record(z.string(), z.unknown()).optional()
const cursor = z.string().nullable().optional()
const jsonObject = z.record(z.string(), z.unknown())

const BaseRequestParamsSchema = z.looseObject({
  _meta: meta,
})

const PaginatedRequestParamsSchema = z.looseObject({
  ...BaseRequestParamsSchema.shape,
  cursor: z.string().optional(),
})

const ResultSchema = z.looseObject({
  _meta: meta,
})

const PaginatedResultSchema = z.looseObject({
  ...ResultSchema.shape,
  nextCursor: z.string().optional(),
})

export const DeliveryModeSchema = z.enum(DELIVERY_MODES)
export const DeliveryErrorCategorySchema = z.enum(DELIVERY_ERROR_CATEGORIES)

export const EventDescriptorSchema = z.looseObject({
  name: z.string(),
  description: z.string().optional(),
  delivery: z.array(DeliveryModeSchema).min(1),
  inputSchema: jsonObject,
  payloadSchema: jsonObject,
  _meta: meta,
})

export const EventOccurrenceSchema = z.looseObject({
  eventId: z.string(),
  name: z.string(),
  timestamp: z.string(),
  data: jsonObject,
  cursor,
  _meta: meta,
})

export const EventsErrorObjectSchema = z.looseObject({
  code: z.number().int(),
  message: z.string(),
  data: jsonObject.optional(),
})

export const ListEventsRequestParamsSchema = PaginatedRequestParamsSchema

export const ListEventsResultSchema = z.looseObject({
  ...PaginatedResultSchema.shape,
  events: z.array(EventDescriptorSchema),
})

const subscriptionRequestFields = {
  ...BaseRequestParamsSchema.shape,
  name: z.string(),
  arguments: jsonObject.optional(),
  cursor,
  maxAgeMs: z.number().int().nonnegative().optional(),
}

export const PollEventsRequestParamsSchema = z.looseObject({
  ...subscriptionRequestFields,
  maxEvents: z.number().int().min(1).optional(),
})

export const PollEventsResultSchema = z.looseObject({
  ...ResultSchema.shape,
  events: z.array(EventOccurrenceSchema),
  cursor,
  truncated: z.boolean().optional(),
  hasMore: z.boolean().optional(),
  nextPollMs: z.number().int().nonnegative().optional(),
})

export const StreamEventsRequestParamsSchema = z.looseObject({
  ...subscriptionRequestFields,
  heartbeatMs: z.number().int().min(1).optional(),
})

export const StreamEventsResultSchema = z.looseObject(ResultSchema.shape)

export const WebhookDeliverySchema = z.looseObject({
  mode: z.literal('webhook'),
  url: z.string(),
  secret: z.string(),
})

export const WebhookTargetSchema = z.looseObject({
  url: z.string(),
})

export const SubscribeEventsRequestParamsSchema = z.looseObject({
  ...subscriptionRequestFields,
  delivery: WebhookDeliverySchema,
  ttlMs: z.number().int().nonnegative().nullable().optional(),
})

export const DeliveryStatusSchema = z.looseObject({
  active: z.boolean(),
  lastDeliveryAt: z.string().nullable().optional(),
  lastError: DeliveryErrorCategorySchema.nullable().optional(),
  failedSince: z.string().optional(),
  throttled: z.boolean().optional(),
  retryAfterMs: z.number().int().nonnegative().optional(),
})

export const SubscribeEventsResultSchema = z.looseObject({
  ...ResultSchema.shape,
  id: z.string(),
  refreshBefore: z.string().nullable(),
  cursor,
  truncated: z.boolean().optional(),
  deliveryStatus: DeliveryStatusSchema.optional(),
})

export const UnsubscribeEventsRequestParamsSchema = z.looseObject({
  ...BaseRequestParamsSchema.shape,
  name: z.string(),
  arguments: jsonObject.optional(),
  delivery: WebhookTargetSchema,
})

export const UnsubscribeEventsResultSchema = z.looseObject(ResultSchema.shape)

export const EventsActiveNotificationParamsSchema = z.looseObject({
  cursor,
  truncated: z.boolean().optional(),
  heartbeatMs: z.number().int().min(1),
  _meta: meta,
})

export const EventNotificationParamsSchema = EventOccurrenceSchema

export const EventsHeartbeatNotificationParamsSchema = z.looseObject({
  cursor,
  _meta: meta,
})

const errorNotificationFields = {
  error: EventsErrorObjectSchema,
  _meta: meta,
}

export const EventsErrorNotificationParamsSchema = z.looseObject(errorNotificationFields)

export const EventsTerminatedNotificationParamsSchema = z.looseObject(errorNotificationFields)

export const WebhookGapBodySchema = z.looseObject({
  type: z.literal('gap'),
  cursor,
})

export const WebhookTerminatedBodySchema = z.looseObject({
  type: z.literal('terminated'),
  error: EventsErrorObjectSchema,
})

export const WebhookVerificationBodySchema = z.looseObject({
  type: z.literal('verification'),
  challenge: z.string(),
})

export const WebhookControlBodySchema = z.discriminatedUnion('type', [
  WebhookGapBodySchema,
  WebhookTerminatedBodySchema,
  WebhookVerificationBodySchema,
])

export const EventsCapabilitySchema = z.looseObject({
  listChanged: z.boolean().optional(),
})

export type DeliveryMode = z.infer<typeof DeliveryModeSchema>
export type DeliveryErrorCategory = z.infer<typeof DeliveryErrorCategorySchema>
export type EventDescriptor = z.infer<typeof EventDescriptorSchema>
export type EventOccurrence = z.infer<typeof EventOccurrenceSchema>
export type EventsErrorObject = z.infer<typeof EventsErrorObjectSchema>
export type ListEventsRequestParams = z.infer<typeof ListEventsRequestParamsSchema>
export type ListEventsResult = z.infer<typeof ListEventsResultSchema>
export type PollEventsRequestParams = z.infer<typeof PollEventsRequestParamsSchema>
export type PollEventsResult = z.infer<typeof PollEventsResultSchema>
export type StreamEventsRequestParams = z.infer<typeof StreamEventsRequestParamsSchema>
export type StreamEventsResult = z.infer<typeof StreamEventsResultSchema>
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>
export type WebhookTarget = z.infer<typeof WebhookTargetSchema>
export type SubscribeEventsRequestParams = z.infer<typeof SubscribeEventsRequestParamsSchema>
export type DeliveryStatus = z.infer<typeof DeliveryStatusSchema>
export type SubscribeEventsResult = z.infer<typeof SubscribeEventsResultSchema>
export type UnsubscribeEventsRequestParams = z.infer<typeof UnsubscribeEventsRequestParamsSchema>
export type UnsubscribeEventsResult = z.infer<typeof UnsubscribeEventsResultSchema>
export type EventsActiveNotificationParams = z.infer<typeof EventsActiveNotificationParamsSchema>
export type EventNotificationParams = z.infer<typeof EventNotificationParamsSchema>
export type EventsHeartbeatNotificationParams = z.infer<
  typeof EventsHeartbeatNotificationParamsSchema
>
export type EventsErrorNotificationParams = z.infer<typeof EventsErrorNotificationParamsSchema>
export type EventsTerminatedNotificationParams = z.infer<
  typeof EventsTerminatedNotificationParamsSchema
>
export type WebhookGapBody = z.infer<typeof WebhookGapBodySchema>
export type WebhookTerminatedBody = z.infer<typeof WebhookTerminatedBodySchema>
export type WebhookVerificationBody = z.infer<typeof WebhookVerificationBodySchema>
export type WebhookControlBody = z.infer<typeof WebhookControlBodySchema>
export type EventsCapability = z.infer<typeof EventsCapabilitySchema>

export function eventsCapabilityOf(
  capabilities: { extensions?: Record<string, unknown> } | undefined,
): EventsCapability | undefined {
  const declared = capabilities?.extensions?.[EVENTS_EXTENSION_ID]
  if (declared === undefined) {
    return undefined
  }
  const parsed = EventsCapabilitySchema.safeParse(declared)
  return parsed.success ? parsed.data : undefined
}
