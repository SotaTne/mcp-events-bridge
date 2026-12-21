import type { Session } from './connection'
import type { ConnectionCheck } from './event-pipe'

export async function check({ client, events }: Session): Promise<ConnectionCheck> {
  const { events: descriptors } = await events.list()
  return { protocolEra: client.getProtocolEra(), eventCount: descriptors.length }
}
