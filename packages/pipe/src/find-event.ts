import type { EventsClientExtension } from '@modelcontextprotocol/client/ext/events'

export type EventDescriptor = Awaited<ReturnType<EventsClientExtension['list']>>['events'][number]

/** Lists every page from the server and returns the named event type, if listed. */
export async function findEvent(
  events: Pick<EventsClientExtension, 'list'>,
  name: string,
): Promise<EventDescriptor | undefined> {
  const { events: descriptors } = await events.list()
  return descriptors.find((descriptor) => descriptor.name === name)
}
