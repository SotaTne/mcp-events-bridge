// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript,
// and reduced to what sending a message needs.

import { concat, utf8, type Bytes } from '../bytes'

const LENGTH_BYTES = 4

/** A message of the control stream: its length, then its JSON. */
export function encodeControlMessage(message: object): Bytes {
  const json = utf8(JSON.stringify(message))
  const length = new Uint8Array(LENGTH_BYTES)
  new DataView(length.buffer).setUint32(0, json.length, true)
  return concat(length, json)
}

/** The messages that are whole, and the bytes that are left for when more have come. */
export function takeControlMessages(received: Bytes): { messages: unknown[]; rest: Bytes } {
  const messages: unknown[] = []
  let rest = received
  while (rest.length >= LENGTH_BYTES) {
    const end = LENGTH_BYTES + new DataView(rest.buffer, rest.byteOffset).getUint32(0, true)
    if (rest.length < end) break
    // An empty one only keeps the connection open.
    if (end > LENGTH_BYTES) {
      messages.push(JSON.parse(new TextDecoder().decode(rest.slice(LENGTH_BYTES, end))))
    }
    rest = rest.slice(end)
  }
  return { messages, rest }
}
