import { expect, it } from 'vitest'
import { subscriptionOf, webhookUrlOf } from '../src/bridge/webhook/webhook-url'

// サーバーは購読を URL ごと覚えている。ここが変わると、前からある購読を更新も解除もできなくなる。
// 形を変えるなら v1 は残し、新しい番号を足すこと。
it('同じ購読には、いつも同じ URL を作る', async () => {
  const url =
    'https://2bd806c97f0e00af1a1fc3328fa763a9.bridge.invalid/v1?principal=alice&name=todo.created&arguments=%7B%22label%22%3A%22%E6%80%A5%E3%81%8E%22%2C%22project%22%3A%22%E4%BB%95%E4%BA%8B%22%7D'
  const target = { name: 'todo.created', arguments: { project: '仕事', label: '急ぎ' } }
  expect(await webhookUrlOf('alice', target)).toBe(url)
  const reordered = { name: 'todo.created', arguments: { label: '急ぎ', project: '仕事' } }
  expect(await webhookUrlOf('alice', reordered)).toBe(url)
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
  const received = new Request(await webhookUrlOf(principal, target), { method: 'POST' })
  expect(subscriptionOf(received.url)).toEqual({ principal, target })
})
