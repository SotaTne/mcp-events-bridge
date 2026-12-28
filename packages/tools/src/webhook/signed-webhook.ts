import { WEBHOOK_SUBSCRIPTION_ID_HEADER } from '@modelcontextprotocol/client/ext/events'

/** For tests: what an MCP server POSTs, signed as the Standard Webhooks specification says. */
export async function signedWebhook(
  secret: string,
  subscriptionId: string,
  content: object,
): Promise<{ headers: Record<string, string>; body: string }> {
  const id = 'msg_1'
  const timestamp = String(Math.floor(Date.now() / 1000))
  const body = JSON.stringify(content)
  const bytes = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.charCodeAt(0))
  const algorithm = { name: 'HMAC', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('raw', bytes, algorithm, false, ['sign'])
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${body}`)
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, signed))
  return {
    headers: {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
      [WEBHOOK_SUBSCRIPTION_ID_HEADER]: subscriptionId,
    },
    body,
  }
}
