import type { AuthInfo } from '@modelcontextprotocol/server'

export type Caller = { principal: string; auth: AuthInfo }

export function expired(auth: Pick<AuthInfo, 'expiresAt'>) {
  return auth.expiresAt !== undefined && auth.expiresAt * 1000 <= Date.now()
}
