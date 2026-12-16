import { describe, expect, it } from 'vitest'
import {
  generateWebhookSecret,
  parseWebhookSecret,
  signWebhook,
  verifyWebhookSignature,
} from './signature'

describe('signature', () => {
  it('generates secrets that parse, and rejects malformed ones', () => {
    const secret = generateWebhookSecret()
    expect(secret.startsWith('whsec_')).toBe(true)
    expect(parseWebhookSecret(secret)?.length).toBe(32)

    expect(parseWebhookSecret('no_prefix')).toBeUndefined()
    expect(parseWebhookSecret('whsec_not base64!')).toBeUndefined()
    expect(parseWebhookSecret(`whsec_${btoa('short')}`)).toBeUndefined()
  })

  it('accepts any matching v1 signature and rejects tampered content', async () => {
    const key = parseWebhookSecret(generateWebhookSecret())!
    const other = parseWebhookSecret(generateWebhookSecret())!
    const header = await signWebhook([other, key], 'msg_1', 1700000000, '{"a":1}')

    expect(await verifyWebhookSignature([key], 'msg_1', 1700000000, '{"a":1}', header)).toBe(true)
    expect(await verifyWebhookSignature([key], 'msg_1', 1700000000, '{"a":2}', header)).toBe(false)
    expect(await verifyWebhookSignature([key], 'msg_2', 1700000000, '{"a":1}', header)).toBe(false)
  })
})
