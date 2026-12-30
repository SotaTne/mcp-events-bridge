import type { AuthInfo } from '@modelcontextprotocol/server'
import type { SubscribeOperations } from '../bridge/types'

/**
 * What an agent sees: only the subscriptions that come to it. With those of the principal's other
 * agents, it would think that it has subscribed already.
 */
export async function ownStatusOf(
  bridge: SubscribeOperations,
  authInfo: AuthInfo | undefined,
  _meta: Record<string, unknown> | undefined,
): Promise<Record<string, unknown>> {
  const { destination: own, subscriptions, ...rest } = await bridge.status(authInfo, _meta)
  return {
    ...rest,
    subscriptions: subscriptions
      .filter(({ destination }) => destination === own)
      .map(({ destination: _destination, ...subscription }) => subscription),
  }
}
