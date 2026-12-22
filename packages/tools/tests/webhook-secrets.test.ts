import { expect, it } from 'vitest'
import { createWebhookSecrets } from '../src/index'

// Subscribing and receiving with these secrets is covered in tests/pipe/local.

const master = 'a-master-secret-of-32-characters'
const url = 'https://a.pipe.invalid/hooks'
const secret = (masterSecret: string, target: string) =>
  createWebhookSecrets(masterSecret).forUrl(target)

it('gives the same URL the same secret, in the format the SDK accepts', async () => {
  // 32 bytes in padded base64.
  expect(await secret(master, url)).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/)
  expect(await secret(master, url)).toBe(await secret(master, url))
  expect(await secret(master, 'https://A.pipe.invalid:443/hooks')).toBe(await secret(master, url))
})

it.each([
  ['host', master, 'https://b.pipe.invalid/hooks'],
  ['path', master, 'https://a.pipe.invalid/other'],
  ['master secret', `${master}!`, url],
])('gives another secret for another %s', async (_, otherMaster, otherUrl) => {
  expect(await secret(otherMaster, otherUrl)).not.toBe(await secret(master, url))
})

it('refuses a master secret short enough to guess', () => {
  expect(() => createWebhookSecrets(master.slice(1))).toThrow(RangeError)
  expect(() => createWebhookSecrets(undefined as unknown as string)).toThrow(RangeError)
})
