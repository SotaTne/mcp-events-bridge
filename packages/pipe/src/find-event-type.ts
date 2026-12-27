import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

export type EventType = Awaited<ReturnType<EventsClientExtension['list']>>['events'][number]

/**
 * Lists every page from the server and returns the named event type.
 * Returns undefined when the caller cannot see it. Callers then send the request without
 * parameter headers and leave the error to the server, which owns visibility.
 */
export async function findEventType(
  events: Pick<EventsClientExtension, 'list'>,
  name: string,
): Promise<EventType | undefined> {
  const { events: eventTypes } = await events.list()
  return eventTypes.find((eventType) => eventType.name === name)
}
