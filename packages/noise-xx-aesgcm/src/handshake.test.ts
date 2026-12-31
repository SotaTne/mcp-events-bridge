import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerHandshake, startHandshake, type Bytes } from './index'

const fromHex = (hex: string): Bytes =>
  Uint8Array.from(hex.match(/../g) ?? [], (digits) => Number.parseInt(digits, 16))
const toHex = (bytes: Bytes) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const utf8 = (text: string): Bytes => new TextEncoder().encode(text)

async function keyPairFrom(hex: string): Promise<CryptoKeyPair> {
  const pkcs8 = fromHex(`302e020100300506032b656e04220420${hex}`)
  const privateKey = await crypto.subtle.importKey('pkcs8', pkcs8, 'X25519', true, ['deriveBits'])
  const { kty, crv, x } = await crypto.subtle.exportKey('jwk', privateKey)
  const publicKey = await crypto.subtle.importKey('jwk', { kty, crv, x }, 'X25519', true, [])
  return { privateKey, publicKey }
}

const createKeyPair = async () =>
  (await crypto.subtle.generateKey('X25519', false, ['deriveBits'])) as CryptoKeyPair

/** 使い捨ての鍵は毎回作るものなので、公開データと比べるときだけ、作られる鍵を決めておく。 */
async function nextKeyIs(hex: string): Promise<void> {
  vi.spyOn(crypto.subtle, 'generateKey').mockResolvedValueOnce(await keyPairFrom(hex))
}

afterEach(() => void vi.restoreAllMocks())

// https://github.com/mcginty/snow/blob/main/tests/vectors/cacophony.txt
describe('Noise の公開データどおりに', () => {
  const vector = {
    prologue: '4a6f686e2047616c74',
    initiator: {
      ephemeral: '893e28b9dc6ca8d611ab664754b8ceb7bac5117349a4439a6b0569da977c464a',
      own: 'e61ef9919cde45dd5f82166404bd08e38bceb5dfdfded0a34c8df7ed542214d1',
    },
    responder: {
      ephemeral: 'bbdb4cdbd309f1a1f2e1456967fe288cadd6f712d65dc7b7793d5e63da6b375b',
      own: '4a3acbfdb163dec651dfa3194dece676d437029c62a408b4c5ea9114246e4893',
    },
  }
  const messages = [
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
  const [opening, answer, closing, ...rest] = messages.map(({ payload, ciphertext }) => ({
    payload: fromHex(payload),
    ciphertext: fromHex(ciphertext),
  }))
  const prologue = fromHex(vector.prologue)

  it('つなぐ側が握手をして、両方向のメッセージを読み書きする', async () => {
    const { ephemeral, own } = vector.initiator
    await nextKeyIs(ephemeral)
    const keyPair = await keyPairFrom(own)
    const started = await startHandshake({ prologue, keyPair, payload: opening!.payload })
    expect(toHex(started.opening)).toBe(messages[0]!.ciphertext)
    const finished = await started.finish(answer!.ciphertext, { payload: closing!.payload })
    expect(toHex(finished.payload)).toBe(messages[1]!.payload)
    expect(toHex(finished.closing)).toBe(messages[2]!.ciphertext)
    const [first, second, third] = rest
    expect(await finished.channel.decrypt(first!.ciphertext)).toEqual(first!.payload)
    expect(await finished.channel.encrypt(second!.payload)).toEqual(second!.ciphertext)
    expect(await finished.channel.decrypt(third!.ciphertext)).toEqual(third!.payload)
  })

  it('つながれる側が握手をして、両方向のメッセージを読み書きする', async () => {
    const { ephemeral, own } = vector.responder
    await nextKeyIs(ephemeral)
    const keyPair = await keyPairFrom(own)
    const answered = await answerHandshake(opening!.ciphertext, {
      prologue,
      keyPair,
      payload: answer!.payload,
    })
    expect(toHex(answered.payload)).toBe(messages[0]!.payload)
    expect(toHex(answered.answer)).toBe(messages[1]!.ciphertext)
    const finished = await answered.finish(closing!.ciphertext)
    expect(toHex(finished.payload)).toBe(messages[2]!.payload)
    const [first, second, third] = rest
    expect(await finished.channel.encrypt(first!.payload)).toEqual(first!.ciphertext)
    expect(await finished.channel.decrypt(second!.ciphertext)).toEqual(second!.payload)
    expect(await finished.channel.encrypt(third!.payload)).toEqual(third!.ciphertext)
  })
})

/** 何も指定せずにつないだ、両側。 */
async function connect() {
  const { opening, finish } = await startHandshake()
  const answered = await answerHandshake(opening)
  const { closing, ...client } = await finish(answered.answer)
  return { client, server: await answered.finish(closing) }
}

describe('何も指定しなくても', () => {
  it('つながり、続けて送ったものが、両方向とも、送った順に読める', async () => {
    const { client, server } = await connect()
    for (const [from, to] of [
      [client.channel, server.channel],
      [server.channel, client.channel],
    ] as const) {
      const sent = await Promise.all(['1', '2'].map((text) => from.encrypt(utf8(text))))
      const read = await Promise.all(sent.map((message) => to.decrypt(message)))
      expect(read).toEqual([utf8('1'), utf8('2')])
    }
  })

  it('鍵はつなぐたびに変わる', async () => {
    const [first, second] = [await connect(), await connect()]
    expect(first.client.theirKey).not.toEqual(second.client.theirKey)
    expect(first.server.theirKey).not.toEqual(second.server.theirKey)
  })
})

it('いつも同じ鍵を使えば、お互いに相手が誰かわかる', async () => {
  const [clientKeys, serverKeys] = [await createKeyPair(), await createKeyPair()]
  const rawKeyOf = async ({ publicKey }: CryptoKeyPair) =>
    new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
  const { opening, finish } = await startHandshake({ keyPair: clientKeys })
  const answered = await answerHandshake(opening, { keyPair: serverKeys })
  const client = await finish(answered.answer)
  const server = await answered.finish(client.closing)
  expect(client.theirKey).toEqual(await rawKeyOf(serverKeys))
  expect(server.theirKey).toEqual(await rawKeyOf(clientKeys))
})

describe('つながない', () => {
  it.each([
    ['使い捨ての鍵', 0],
    ['相手の鍵', 40],
    ['最後の印', 95],
  ])('答えが書き換えられていたとき: %s', async (_, position) => {
    const { opening, finish } = await startHandshake()
    const { answer } = await answerHandshake(opening)
    answer[position]! ^= 1
    await expect(finish(answer)).rejects.toThrow()
  })

  it.each([
    ['相手の鍵', 0],
    ['最後の印', 63],
  ])('締めくくりが書き換えられていたとき: %s', async (_, position) => {
    const { opening, finish } = await startHandshake()
    const answered = await answerHandshake(opening)
    const { closing } = await finish(answered.answer)
    closing[position]! ^= 1
    await expect(answered.finish(closing)).rejects.toThrow()
  })

  it('前提として渡したものが、両側で違うとき', async () => {
    const { opening, finish } = await startHandshake({ prologue: utf8('v1') })
    const { answer } = await answerHandshake(opening, { prologue: utf8('v2') })
    await expect(finish(answer)).rejects.toThrow()
  })

  it('途中で切れているとき', async () => {
    const { opening, finish } = await startHandshake()
    await expect(answerHandshake(opening.slice(0, 31))).rejects.toThrow()
    const { answer } = await answerHandshake(opening)
    await expect(finish(answer.slice(0, 60))).rejects.toThrow()
  })

  it('秘密が誰にでもわかってしまう鍵を送られたとき', async () => {
    await expect(answerHandshake(new Uint8Array(32))).rejects.toThrow()
  })
})

describe('つながった後', () => {
  it('書き換えられたもの、順番が違うもの、2 回目のものは読まない', async () => {
    const changed = await connect()
    const message = await changed.server.channel.encrypt(utf8('返事'))
    message[0]! ^= 1
    await expect(changed.client.channel.decrypt(message)).rejects.toThrow()

    const skipped = await connect()
    await skipped.server.channel.encrypt(utf8('1'))
    const second = await skipped.server.channel.encrypt(utf8('2'))
    await expect(skipped.client.channel.decrypt(second)).rejects.toThrow()

    const repeated = await connect()
    const once = await repeated.server.channel.encrypt(utf8('1'))
    await repeated.client.channel.decrypt(once)
    await expect(repeated.client.channel.decrypt(once)).rejects.toThrow()
  })

  // 同じ番号で暗号化すると破られやすくなる。両側が同じように間違えると、読めてしまうので気づけない。
  it('同じ文を何百回送っても、暗号化したものは毎回違う', async () => {
    const { client } = await connect()
    const sent = await Promise.all(
      Array.from({ length: 300 }, () => client.channel.encrypt(utf8('同じ文'))),
    )
    expect(new Set(sent.map(toHex)).size).toBe(300)
  })

  it('Noise で決められた長さまで送れて、それより長いものは送る前に断る', async () => {
    const { client, server } = await connect()
    const longest = new Uint8Array(65_519)
    await expect(client.channel.encrypt(new Uint8Array(65_520))).rejects.toThrow('too long')
    expect(await server.channel.decrypt(await client.channel.encrypt(longest))).toEqual(longest)
    await expect(startHandshake({ payload: new Uint8Array(65_504) })).rejects.toThrow('too long')
  })
})
