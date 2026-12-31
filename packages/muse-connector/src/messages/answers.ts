// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and reduced to what sending a message needs.

import { concat, type Bytes } from '../bytes'
import { decodeMessage } from './protobuf'

/** A part of the answer to the request with this `streamId`. */
export type AnswerPart = { streamId: number } & (
  | { kind: 'start'; status: number; body: Bytes; isLast: boolean }
  | { kind: 'body'; body: Bytes; isLast: boolean }
  /** Muse gave up on the request. */
  | { kind: 'reset'; reason: string }
)

/**
 * Reads what comes from Muse, piece by piece in the order it came. Answers `undefined` while pieces
 * are missing, and for what is no answer.
 */
export function createAnswerReader(): (piece: Bytes) => AnswerPart | undefined {
  const incomplete = new Map<bigint, Map<number, Bytes>>()

  /** The whole content, once its last piece is here. */
  function join(data: Bytes): Bytes | undefined {
    const piece = decodeMessage(data)
    const [group, index] = [piece.integer(1), Number(piece.integer(2))]
    const total = Number(piece.integer(3)) || 1
    const pieces = incomplete.get(group) ?? new Map<number, Bytes>()
    pieces.set(index, piece.bytes(4))
    if (pieces.size < total) {
      incomplete.set(group, pieces)
      return undefined
    }
    incomplete.delete(group)
    return concat(...Array.from({ length: total }, (_, index) => pieceAt(pieces, index)))
  }

  return (data) => {
    const content = join(data)
    if (!content) return undefined
    const frame = decodeMessage(decodeMessage(content).bytes(1))
    const streamId = Number(frame.integer(1))
    if (frame.has(3)) {
      const start = decodeMessage(frame.bytes(3))
      const status = Number(start.integer(1))
      const isLast = start.integer(4) === 1n
      return { streamId, kind: 'start', status, body: start.bytes(3), isLast }
    }
    if (frame.has(4)) {
      const more = decodeMessage(frame.bytes(4))
      return { streamId, kind: 'body', body: more.bytes(1), isLast: more.integer(2) === 1n }
    }
    if (frame.has(5)) {
      return { streamId, kind: 'reset', reason: decodeMessage(frame.bytes(5)).text(2) }
    }
    return undefined
  }
}

function pieceAt(pieces: Map<number, Bytes>, index: number): Bytes {
  const piece = pieces.get(index)
  if (!piece) throw new Error(`Piece ${index} of an answer from Muse is missing`)
  return piece
}
