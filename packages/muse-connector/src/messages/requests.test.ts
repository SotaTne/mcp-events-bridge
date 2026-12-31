import { expect, it } from 'vitest'
import { utf8, type Bytes } from '../bytes'
import { decodeMessage } from './protobuf'
import { encodeBodyPart, encodeRequest } from './requests'

/** Muse が最初に見る、宛先と中身。 */
function open(piece: Bytes) {
  const outer = decodeMessage(piece)
  expect([outer.integer(2), outer.integer(3)]).toEqual([0n, 1n]) // 1 個のうちの最初
  const addressed = decodeMessage(outer.bytes(4))
  const frame = decodeMessage(addressed.bytes(2))
  return { service: addressed.integer(1), streamId: frame.integer(1), frame }
}

it('1 回で終わる依頼は、本文と、これで終わりという印を付ける', () => {
  const body = utf8('{"message":"通知"}')
  const headers = { 'Content-Type': 'application/json' }
  const { service, streamId, frame } = open(
    encodeRequest({
      service: 'daemon',
      streamId: 2,
      method: 'POST',
      path: '/chat/stream',
      headers,
      body,
    }),
  )
  expect([service, streamId]).toEqual([0n, 2n])
  const request = decodeMessage(frame.bytes(2))
  const header = decodeMessage(request.bytes(3))
  expect([request.text(1), request.text(2)]).toEqual(['POST', '/chat/stream'])
  expect([header.text(1), header.text(2)]).toEqual(['Content-Type', 'application/json'])
  expect([request.bytes(4), request.integer(5)]).toEqual([body, 1n])
})

it('本文なしで始めた依頼は開いたままで、後から続きを送れる', () => {
  const target = { service: 'gadget', streamId: 1 } as const
  const started = open(encodeRequest({ ...target, method: 'POST', path: '/control' }))
  const more = open(encodeBodyPart(target, utf8('続き')))
  expect(decodeMessage(started.frame.bytes(2)).has(5)).toBe(false)
  for (const { service, streamId } of [started, more]) expect([service, streamId]).toEqual([6n, 1n])
  const part = decodeMessage(more.frame.bytes(4))
  expect([part.text(1), part.has(2)]).toEqual(['続き', false])
})

it('長すぎて 1 回で送れないものは、送る前に断る', () => {
  const target = { service: 'daemon', streamId: 1 } as const
  expect(() => encodeBodyPart(target, new Uint8Array(65_490))).toThrow('too long')
})
