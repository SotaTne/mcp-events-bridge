import type { Session } from './connection'
import type { ConnectionCheck } from './event-pipe'

export async function check({ client, receiver }: Session): Promise<ConnectionCheck> {
  const { events } = await receiver.list()
  return { protocolEra: client.getProtocolEra(), eventCount: events.length }
}
