import { expect, it } from 'vitest'
import { decodeMessage, encodeMessage } from './protobuf'

// 正解は protobuf の公式の説明にある例。https://protobuf.dev/programming-guides/encoding/
it.each([
  ['150 という数', [[1, 150]], [0x08, 0x96, 0x01]],
  ['testing という文字', [[2, 'testing']], [0x12, 0x07, 0x74, 0x65, 0x73, 0x74, 0x69, 0x6e, 0x67]],
  ['中に入れたメッセージ', [[3, [[1, 150]]]], [0x1a, 0x03, 0x08, 0x96, 0x01]],
] satisfies [string, Parameters<typeof encodeMessage>[0], number[]][])(
  '公式の例どおりに書く: %s',
  (_, fields, bytes) => {
    expect(encodeMessage(fields)).toEqual(Uint8Array.from(bytes))
  },
)

it('大きな数も、書いたとおりに読める', () => {
  const message = decodeMessage(
    encodeMessage([
      [1, 0xffff_ffff],
      [2, '通知'],
    ]),
  )
  expect([message.integer(1), message.text(2)]).toEqual([0xffff_ffffn, '通知'])
})

it('知らない項目は飛ばし、ない項目は初期値で読む', () => {
  const fixed64 = [0x79, 1, 2, 3, 4, 5, 6, 7, 8]
  const fixed32 = [0x7d, 1, 2, 3, 4]
  const message = decodeMessage(Uint8Array.of(...fixed64, ...fixed32, 0x08, 0x01))
  expect(message.integer(1)).toBe(1n)
  expect([message.integer(2), message.text(2), message.has(2)]).toEqual([0n, '', false])
})

it.each([
  ['数の途中', [0x08, 0x96]],
  ['文字の途中', [0x12, 0x07, 0x74]],
  ['終わらない数', [0x08, ...Array<number>(11).fill(0xff)]],
  ['知らない種類の項目', [0x0b]],
])('壊れていれば、読めた振りをしない: %s', (_, bytes) => {
  expect(() => decodeMessage(Uint8Array.from(bytes))).toThrow('The message')
})
