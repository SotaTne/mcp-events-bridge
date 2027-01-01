import { expect, it } from 'vitest'
import type { Recipient, SubscriptionTarget } from '../types'
import { subscriptionOf, webhookUrlOf } from './webhook-url'

const masterSecret = 'a-master-secret-of-32-characters'
const urlOf = (recipient: Recipient, target: SubscriptionTarget) =>
  webhookUrlOf(recipient, target, masterSecret)

// サーバーは購読を URL ごと覚えている。ここが変わると、前からある購読を更新も解除もできなくなる。
// 形を変えるなら v1 は残し、新しい番号を足すこと。
it('同じ購読には、いつも同じ URL を作る', async () => {
  const url =
    'https://29105577c2b73c2bb2dfbe947a14f862.mcp-events-polyfill.invalid/v1?principal=alice&name=todo.created&arguments=%7B%22label%22%3A%22%E6%80%A5%E3%81%8E%22%2C%22project%22%3A%22%E4%BB%95%E4%BA%8B%22%7D'
  const target = { name: 'todo.created', arguments: { project: '仕事', label: '急ぎ' } }
  expect(await urlOf({ principal: 'alice' }, target)).toBe(url)
  const reordered = { name: 'todo.created', arguments: { label: '急ぎ', project: '仕事' } }
  expect(await urlOf({ principal: 'alice' }, reordered)).toBe(url)
})

// サーバーは、同じホストに新しく始める購読を 1 分に 10 個までしか受け付けない。
it('利用者、種類、条件のどれかが違えば、別のホストにする', async () => {
  const urls = await Promise.all([
    urlOf({ principal: 'alice' }, { name: 'todo.created', arguments: { project: '仕事' } }),
    urlOf({ principal: 'bob' }, { name: 'todo.created', arguments: { project: '仕事' } }),
    urlOf({ principal: 'alice' }, { name: 'todo.completed', arguments: { project: '仕事' } }),
    urlOf({ principal: 'alice' }, { name: 'todo.created', arguments: { project: '家事' } }),
  ])
  expect(new Set(urls.map((url) => new URL(url).host)).size).toBe(4)
})

it.each([
  [
    '記号や絵文字',
    'a&b=c+d#/例え@x',
    { q: '100% "引用" & 😀 \n', nested: { list: [1, null, true] } },
  ],
  ['引数なし', 'alice', {}],
])('届いた URL から、誰のどの購読かを元どおりに読む: %s', async (_, principal, args) => {
  const target = { name: 'todo.created', arguments: args }
  const received = new Request(await urlOf({ principal }, target), { method: 'POST' })
  expect(subscriptionOf(received.url)).toEqual({ recipient: { principal }, target })
})

it('条件が長くて、サーバーが受け付ける URL に入らなければ、理由を伝えて断る', async () => {
  const long = { name: 'todo.created', arguments: { project: 'あ'.repeat(1000) } }
  await expect(urlOf({ principal: 'alice' }, long)).rejects.toThrow('too long')
})

it('一番長い名前でも、名前だけで URL からあふれることはない', async () => {
  const target = { name: '注'.repeat(170), arguments: { project: '仕事' } }
  const url = await urlOf({ principal: 'a-user-id-of-36-characters-like-uuid' }, target)
  expect(subscriptionOf(url).target).toEqual(target)
})

it('届け先が違えば、別のホストにし、URL から届け先も元どおりに読む', async () => {
  const target = { name: 'todo.created', arguments: { project: '仕事' } }
  const recipients = [
    { principal: 'alice' },
    { principal: 'alice', destination: '' },
    { principal: 'alice', destination: 'codex:会話 1&2' },
  ]
  const urls = await Promise.all(recipients.map((it) => urlOf(it, target)))
  expect(new Set(urls.map((url) => new URL(url).host)).size).toBe(3)
  expect(urls.map((url) => subscriptionOf(url).recipient)).toEqual(recipients)
})

// 推測できると、他人がその宛先への確認を失敗させ続けて、本人の購読を邪魔できる。
it('秘密の値が違えば、別のホストにする', async () => {
  const target = { name: 'todo.created', arguments: { project: '仕事' } }
  const guessed = await webhookUrlOf({ principal: 'alice' }, target, `${masterSecret}!`)
  expect(new URL(guessed).host).not.toBe(new URL(await urlOf({ principal: 'alice' }, target)).host)
})

// 誰の購読かは URL だけが知っている。読み違えると、他人のイベントが届く。
it('区切りに見える文字をどう組み合わせても、別の購読と同じ URL にならず、元どおりに読める', async () => {
  const pieces = [
    'a',
    '',
    '&',
    '=',
    '#',
    '?',
    '/',
    '%26',
    '+',
    ' ',
    '"',
    ',',
    '&principal=a',
    '\0',
    'é',
    'e\u0301',
  ]
  const urls = new Set<string>()
  for (const principal of pieces) {
    for (const destination of pieces) {
      for (const name of pieces) {
        const target = { name, arguments: { [destination]: principal } }
        const url = await urlOf({ principal, destination }, target)
        const received = new Request(url).url
        expect(subscriptionOf(received)).toEqual({ recipient: { principal, destination }, target })
        urls.add(received)
      }
    }
  }
  expect(urls.size).toBe(pieces.length ** 3)
})
