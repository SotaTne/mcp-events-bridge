import { expect, it } from 'vitest'
import { concat, utf8 } from '../bytes'
import { encodeControlMessage, takeControlMessages } from './control'

it('長さを小さい桁から 4 バイトで書き、その後に JSON を書く', () => {
  expect(encodeControlMessage({ a: '通' })).toEqual(
    concat(Uint8Array.of(11, 0, 0, 0), utf8('{"a":"通"}')),
  )
})

it('そろったものだけを読み、途中のものは残す。空のものは飛ばす', () => {
  const [first, second] = [encodeControlMessage({ id: 1 }), encodeControlMessage({ id: 2 })]
  const { messages, rest } = takeControlMessages(
    concat(new Uint8Array(4), first, second.slice(0, 6)),
  )
  expect([messages, rest]).toEqual([[{ id: 1 }], second.slice(0, 6)])
  expect(takeControlMessages(concat(rest, second.slice(6))).messages).toEqual([{ id: 2 }])
  expect(takeControlMessages(second.slice(0, 3)).rest).toEqual(second.slice(0, 3))
})
