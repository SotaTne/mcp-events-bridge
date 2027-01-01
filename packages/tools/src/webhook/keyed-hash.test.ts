import { expect, it } from 'vitest'
import { keyedHashOf } from './keyed-hash'

const masterSecret = 'a-master-secret-of-32-characters'

// 宛先はログに残る。署名の秘密と同じ鍵から作ると、そこから秘密が漏れるおそれがある。
it('同じ文でも、使い道が違えば、別の鍵を使う', async () => {
  const signing = await keyedHashOf('text', { masterSecret, purpose: 'webhook signing' })
  expect(signing).toEqual(await keyedHashOf('text', { masterSecret, purpose: 'webhook signing' }))
  expect(signing).not.toEqual(await keyedHashOf('text', { masterSecret, purpose: 'webhook host' }))
})
