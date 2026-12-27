import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { deriveWebhookSecrets, type DerivedWebhookSecrets } from '@mcp-events-polyfill/tools'
import { expect, it } from 'vitest'
import { createOwnersApp, target, urlOf } from '../app/owners'

// alice は自分の URL で購読している。mallory はログインできる別の利用者で、alice の URL を
// 知っていて、events/subscribe を直接呼べる。知らないのはアプリの秘密の値だけ。
async function aliceSubscribed() {
  const app = createOwnersApp()
  const url = urlOf('alice')
  const secret = await app.secrets.forUrl(url)
  await app.pipeOf('alice').subscribeWebhook(target, { url, secret })
  return { ...app, alice: app.pipeOf('alice'), mallory: app.pipeOf('mallory'), url, secret }
}

it('前提: 本人が自分の URL で購読すれば、本人のイベントだけが届く', async () => {
  const { emitForEach, received } = await aliceSubscribed()
  await emitForEach('alice', 'mallory')
  expect(received).toEqual(['alice < alice'])
})

it.each([
  ['自分で作った鍵', async () => generateWebhookSecret()],
  ['自分の URL の正しい鍵', async (secrets) => secrets.forUrl(urlOf('mallory'))],
  [
    '推測した秘密の値から計算した鍵',
    async () => deriveWebhookSecrets('a-guessed-secret-of-32-characters').forUrl(urlOf('alice')),
  ],
] satisfies [string, (secrets: DerivedWebhookSecrets) => Promise<string>][])(
  '他人の URL を %s で購読しても成立せず、相手の受信も妨げない',
  async (_, secretOf) => {
    const { mallory, secrets, emitForEach, received, url } = await aliceSubscribed()
    const secret = await secretOf(secrets)

    await expect(mallory.subscribeWebhook(target, { url, secret })).rejects.toThrow(
      'challenge_failed',
    )

    await emitForEach('alice', 'mallory')
    expect(received).toEqual(['alice < alice'])
  },
)

it('自分に届いた署名付きの webhook を他人の URL に送り直しても拒否される', async () => {
  const { mallory, secrets, emitForEach, received, sent, receive, url } = await aliceSubscribed()
  const own = urlOf('mallory')
  await mallory.subscribeWebhook(target, { url: own, secret: await secrets.forUrl(own) })
  await emitForEach('mallory')
  expect(received.splice(0)).toEqual(['mallory < mallory'])

  const { headers, body } = sent.at(-1)!
  const replayed = await receive(new Request(url, { method: 'POST', headers, body }), 'alice')

  expect(replayed.status).toBe(401)
  expect(received).toEqual([])
})

it('他人の URL を指定して解除しても、相手の購読は残る', async () => {
  const { mallory, emitForEach, received, url } = await aliceSubscribed()
  await expect(mallory.unsubscribeWebhook(target, url)).rejects.toThrow('not found')
  await emitForEach('alice')
  expect(received).toEqual(['alice < alice'])
})

// 上のシナリオを止めているのが鍵だけであることを示す。秘密の値は必ず守ること。
it('限界: 秘密の値が漏れると、他人の URL に自分のイベントを送れる。相手のイベントは読めない', async () => {
  const { mallory, emitForEach, received, url, secret } = await aliceSubscribed()
  await mallory.subscribeWebhook(target, { url, secret })
  await emitForEach('alice', 'mallory')
  expect(received.sort()).toEqual(['alice < alice', 'alice < mallory'])
})
