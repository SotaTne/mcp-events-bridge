import type { Client } from '@modelcontextprotocol/client'
import { EVENTS_LIST_METHOD } from 'sdk-client-preview/ext/events'
import type { ListEventsResult } from 'sdk-client-preview/ext/events'

/** `result` with push taken out of every event type's delivery modes, and types left with none dropped. */
export function withoutPush(result: ListEventsResult): ListEventsResult {
  return {
    ...result,
    events: result.events.flatMap((descriptor) => {
      const delivery = descriptor.delivery.filter((mode) => mode !== 'push')
      return delivery.length === 0 ? [] : [{ ...descriptor, delivery }]
    }),
  }
}

/**
 * Makes `client` see no push delivery in `events/list` results, so a subscription selects webhook
 * or poll, and `delivery: 'push'` is refused with `NoCompatibleDeliveryModeError`. A 2.5 `Client`
 * cannot open the stream push needs.
 */
export function hidePushDelivery(client: Client): void {
  const request = client.request.bind(client)
  client.request = (async (...args: Parameters<Client['request']>) => {
    const result: unknown = await request(...args)
    return args[0].method === EVENTS_LIST_METHOD ? withoutPush(result as ListEventsResult) : result
  }) as Client['request']
}
