import { expect, it } from 'vitest'
import { subscriptionKey } from './subscription-key'

const name = 'todo.created'
const key = (args?: Record<string, unknown>) =>
  subscriptionKey({ principal: 'alice' }, { name, arguments: args })

it.each([
  ['引数の順番', { a: 1, b: 2 }, { b: 2, a: 1 }],
  ['入れ子の中の順番', { x: [{ a: 1, b: 2 }] }, { x: [{ b: 2, a: 1 }] }],
  ['引数なしと空の引数', undefined, {}],
])('同じ購読とみなす: %s', (_, one, other) => {
  expect(key(one)).toBe(key(other))
})

it('利用者、届け先、イベント、引数の値・型・配列の順番が違えば、別の購読とみなす', () => {
  const keys = [
    key(),
    subscriptionKey({ principal: 'mallory' }, { name }),
    subscriptionKey({ principal: 'alice', destination: 'codex' }, { name }),
    subscriptionKey({ principal: 'alice', destination: 'muse' }, { name }),
    subscriptionKey({ principal: 'alice' }, { name: 'todo.deleted' }),
    key({ a: 1 }),
    key({ a: '1' }),
    key({ a: [1, 2] }),
    key({ a: [2, 1] }),
    key({ a: { 0: 1, 1: 2 } }),
  ]
  expect(new Set(keys).size).toBe(keys.length)
})

it('利用者とイベントの境目をずらしても、他人の購読と重ならない', () => {
  const joined = (principal: string, event: string) =>
    subscriptionKey({ principal }, { name: event })
  expect(joined('a', 'b.c')).not.toBe(joined('a.b', 'c'))
  expect(joined('a","b', 'c')).not.toBe(joined('a', 'b","c'))
})
