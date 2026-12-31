// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and reduced to what sending a message needs.

import { type Bytes } from '../bytes'
import { encodeMessage, type Field } from './protobuf'

/** The parts of a Muse that take requests, by the number they have on the wire. */
const SERVICES = { daemon: 0, gadget: 6 }

/** Where a request goes, and which one it is of those on the same connection, from 1. */
export interface RequestTarget {
  service: keyof typeof SERVICES
  streamId: number
}

export interface MuseRequest extends RequestTarget {
  method: string
  path: string
  headers?: Record<string, string>
  /** Without one, the request stays open for `encodeBodyPart`. */
  body?: Bytes
}

export function encodeRequest({ method, path, headers = {}, body, ...target }: MuseRequest): Bytes {
  return encodeFrame(target, [
    2,
    [
      [1, method],
      [2, path],
      ...Object.entries(headers).map(([name, value]): Field => [
        3,
        [
          [1, name],
          [2, value],
        ],
      ]),
      ...(body
        ? ([
            [4, body],
            [5, 1],
          ] satisfies Field[])
        : []),
    ],
  ])
}

/** More of the body of a request that stays open. */
export function encodeBodyPart(target: RequestTarget, part: Bytes): Bytes {
  return encodeFrame(target, [4, [[1, part]]])
}

/** The longest content of one piece. The protocol has several for more, which nothing here needs. */
const MAX_PIECE_LENGTH = 65_489

function encodeFrame({ service, streamId }: RequestTarget, content: Field): Bytes {
  const addressed = encodeMessage([
    // Zero is left out, as protobuf does with defaults.
    ...(SERVICES[service] ? ([[1, SERVICES[service]]] satisfies Field[]) : []),
    [2, [[1, streamId], content]],
  ])
  if (addressed.length > MAX_PIECE_LENGTH) throw new Error('The request to Muse is too long')
  const [pieceGroup] = crypto.getRandomValues(new Uint32Array(1))
  return encodeMessage([
    [1, pieceGroup!],
    [3, 1],
    [4, addressed],
  ])
}
