import { expect, it } from 'vitest'
import { utf8, type Bytes } from '../bytes'
import { createAnswerReader } from './answers'
import { encodeMessage, type Field } from './protobuf'

const contentOf = (streamId: number, frame: Field) => encodeMessage([[1, [[1, streamId], frame]]])
const whole = (streamId: number, frame: Field) => encodeMessage([[4, contentOf(streamId, frame)]])

it('始まり、続き、中止を読み分け、どの依頼への答えかがわかる', () => {
  const read = createAnswerReader()
  const text = (part: string) => utf8(part)
  expect(
    read(
      whole(1, [
        3,
        [
          [1, 200],
          [3, '始'],
        ],
      ]),
    ),
  ).toEqual({
    streamId: 1,
    kind: 'start',
    status: 200,
    body: text('始'),
    isLast: false,
  })
  expect(
    read(
      whole(2, [
        3,
        [
          [1, 403],
          [4, 1],
        ],
      ]),
    ),
  ).toMatchObject({ status: 403, isLast: true })
  expect(
    read(
      whole(1, [
        4,
        [
          [1, '終'],
          [2, 1],
        ],
      ]),
    ),
  ).toEqual({
    streamId: 1,
    kind: 'body',
    body: text('終'),
    isLast: true,
  })
  expect(
    read(
      whole(3, [
        5,
        [
          [1, 4],
          [2, 'busy'],
        ],
      ]),
    ),
  ).toEqual({
    streamId: 3,
    kind: 'reset',
    reason: 'busy',
  })
})

it('分けて届いた答えは、全部そろってから、順番どおりにつないで読む', () => {
  const read = createAnswerReader()
  const piecesOf = (group: number, content: Bytes) =>
    [0, 1, 2].map((index) => {
      const part = content.slice(index * 8, index === 2 ? undefined : (index + 1) * 8)
      return encodeMessage([
        [1, group],
        [2, index],
        [3, 3],
        [4, part],
      ])
    })
  const first = piecesOf(1, contentOf(1, [4, [[1, 'a'.repeat(20)]]]))
  const second = piecesOf(2, contentOf(2, [4, [[1, 'b'.repeat(20)]]]))
  const arriving = [first[2]!, second[0]!, first[0]!, second[1]!]
  expect(arriving.map(read)).toEqual([undefined, undefined, undefined, undefined])
  expect(read(first[1]!)).toMatchObject({ streamId: 1, body: utf8('a'.repeat(20)) })
  expect(read(second[2]!)).toMatchObject({ streamId: 2, body: utf8('b'.repeat(20)) })
})

it('答えでないものは無視する', () => {
  expect(createAnswerReader()(whole(1, [9, []]))).toBeUndefined()
})
