import { createEventPipe, type EventPipe } from '@mcp-events-polyfill/pipe'
import type { AuthInfo } from '@modelcontextprotocol/server'
import type { OptionsForEveryMode } from './types'

/** Speaks to the server as one caller. */
export function createCallerPipe(
  { fetch, onError }: Required<OptionsForEveryMode>,
  authInfo: AuthInfo | undefined,
): EventPipe {
  return createEventPipe({ fetch: (request) => fetch(request, authInfo), onError })
}
