import { describe, expect, it } from 'vitest'
import { utf8, type Bytes } from '../bytes'
import { startHandshake } from './handshake'
import { createKeyPair, type KeyPair } from './key-pair'
import { answerHandshake } from './responder.testing'

const fromHex = (hex: string): Bytes =>
  Uint8Array.from(hex.match(/../g)!, (digits) => Number.parseInt(digits, 16))
const toHex = (bytes: Bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

async function keyPairFrom(hex: string): Promise<KeyPair> {
  const pkcs8 = fromHex(`302e020100300506032b656e04220420${hex}`)
  const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, 'X25519', true, ['deriveBits'])
  const { x } = await crypto.subtle.exportKey('jwk', privateKey)
  const publicKey = atob(x!.replaceAll('-', '+').replaceAll('_', '/'))
  return { privateKey, publicKey: Uint8Array.from(publicKey, (char) => char.charCodeAt(0)) }
}

async function connect() {
  const { opening, finish } = await startHandshake()
  const [ephemeral, own] = [await createKeyPair(), await createKeyPair()]
  const muse = await answerHandshake(opening, { ephemeral, own })
  return { muse, finish }
}

// 相手役が正しくなければ、下のテストは何も確かめたことにならない。
// https://github.com/mcginty/snow/blob/main/tests/vectors/cacophony.txt
describe('テストの相手役は、Noise の公開データどおりに', () => {
  const vector = {
    prologue: '4a6f686e2047616c74',
    ephemeral: 'bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b',
    own: '4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893',
  }
  const [opening, answer, closing, ...rest] = [
    {
      payload: '4c756477696720766f6e204d69736573',
      ciphertext:
        'ca35def5ae56cec33dc2036731ab14896bc4c75dbb07a61f879f8e3afa4c79444c756477696720766f6e204d69736573',
    },
    {
      payload: '4d757272617920526f746862617264',
      ciphertext:
        '95ebc60d2b1fa672c1f46a8aa265ef51bfe38e7ccb39ec5be34069f144808843757117acceb05bd7a45733bc22015c97a9d0cbaf41b80446d5988ff5127235d76b79eade70f473d6a4ef521fdcbeda5340d01e028ba793fc059f2724a83af05f12dda0448a7621a926b379a92477fd',
    },
    {
      payload: '462e20412e20486179656b',
      ciphertext:
        'c90f1cf77eba4e50edb038991565e36c9758943a989229b6051244dc4fbecb6946744b401af2ee1a5881b65fbb87fd07cb6a328ececc9ce6ce84c399dc332d4fd521fa4bb7f467ce909395',
    },
    {
      payload: '4361726c204d656e676572',
      ciphertext: 'bc3fa77f6aca3e8466d7dc6bea10013e88a6a29add5132b461806c',
    },
    {
      payload: '4a65616e2d426170746973746520536179',
      ciphertext: '250b01074cdfe0df2ecf8ccbf1737b15a2ddb5b52fd9a396604e9c793cee3b3bb9',
    },
    {
      payload: '457567656e2042f6686d20766f6e2042617765726b',
      ciphertext: '449d4d433b3cdc3d02bf6fc881774b9df54366ebcffb9689bb13f14709822cd7ef42bcdb4d',
    },
  ]

  it('握手をして、両方向のメッセージを読み書きする', async () => {
    const muse = await answerHandshake(fromHex(opening!.ciphertext), {
      prologue: fromHex(vector.prologue),
      ephemeral: await keyPairFrom(vector.ephemeral),
      own: await keyPairFrom(vector.own),
      payload: fromHex(answer!.payload),
    })
    expect(toHex(muse.answer)).toBe(answer!.ciphertext)
    const { payload, incoming, outgoing } = await muse.finish(fromHex(closing!.ciphertext))
    expect(toHex(payload)).toBe(closing!.payload)
    // 握手の最後を送ったのは自分なので、次に送るのは相手役から。
    const [first, second, third] = rest
    expect(toHex(await outgoing.encrypt(fromHex(first!.payload)))).toBe(first!.ciphertext)
    expect(toHex(await incoming.decrypt(fromHex(second!.ciphertext)))).toBe(second!.payload)
    expect(toHex(await outgoing.encrypt(fromHex(third!.payload)))).toBe(third!.ciphertext)
  })
})

describe('握手が済むと', () => {
  it('続けて送っても、両方向とも、送った順に読める', async () => {
    const { muse, finish } = await connect()
    const { closing, channel } = await finish(muse.answer)
    const { incoming, outgoing } = await muse.finish(closing)
    const sent = await Promise.all(['1', '2'].map((text) => channel.encrypt(utf8(text))))
    expect(await incoming.decrypt(sent[0]!)).toEqual(utf8('1'))
    expect(await incoming.decrypt(sent[1]!)).toEqual(utf8('2'))
    expect(await channel.decrypt(await outgoing.encrypt(utf8('返事')))).toEqual(utf8('返事'))
  })

  it('途中で書き換えられた返事は読まない', async () => {
    const { muse, finish } = await connect()
    const { closing, channel } = await finish(muse.answer)
    const { outgoing } = await muse.finish(closing)
    const reply = await outgoing.encrypt(utf8('返事'))
    reply[0]! ^= 1
    await expect(channel.decrypt(reply)).rejects.toThrow()
  })
})

it.each([
  ['鍵', 0],
  ['暗号化された鍵', 40],
  ['最後の印', 95],
])('握手の返事が書き換えられていれば、つながない: %s', async (_, position) => {
  const { muse, finish } = await connect()
  muse.answer[position]! ^= 1
  await expect(finish(muse.answer)).rejects.toThrow()
})
