// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and reduced to what sending a message needs.

import { concat, utf8, type Bytes } from '../bytes'

/** A field's number and value. A list of fields is a message inside the message. */
export type Field = [number: number, value: number | string | Bytes | Field[]]

const VARINT = 0
const FIXED_64 = 1
const DELIMITED = 2
const FIXED_32 = 5

export function encodeMessage(fields: Field[]): Bytes {
  return concat(
    ...fields.map(([number, value]) => {
      if (typeof value === 'number') return concat(varint(number * 8 + VARINT), varint(value))
      const content =
        typeof value === 'string'
          ? utf8(value)
          : Array.isArray(value)
            ? encodeMessage(value)
            : value
      return concat(varint(number * 8 + DELIMITED), varint(content.length), content)
    }),
  )
}

function varint(value: number): Bytes {
  const bytes: number[] = []
  let rest = value
  for (; rest >= 0x80; rest = Math.floor(rest / 0x80)) bytes.push((rest % 0x80) + 0x80)
  return Uint8Array.of(...bytes, rest)
}

/** Reads a field by its number. One that is not there has its default, as protobuf says. */
export interface MessageReader {
  /** As big as it is, since a 64-bit number does not fit in a `number`. */
  integer(field: number): bigint
  bytes(field: number): Bytes
  text(field: number): string
  has(field: number): boolean
}

/** @throws {Error} when `data` ends in the middle of a field, or has a kind of field unknown here. */
export function decodeMessage(data: Bytes): MessageReader {
  const values = new Map<number, bigint | Bytes>()
  let offset = 0

  function take(length: number): Bytes {
    if (offset + length > data.length) throw new Error('The message ends in the middle of a field')
    offset += length
    return data.slice(offset - length, offset)
  }

  function takeVarint(): bigint {
    let value = 0n
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = take(1)[0]!
      value |= BigInt(byte & 0x7f) << shift
      if (byte < 0x80) return value
    }
    throw new Error('The message has a number that is too long')
  }

  while (offset < data.length) {
    const key = Number(takeVarint())
    const number = Math.floor(key / 8)
    const kind = key % 8
    if (kind === VARINT) values.set(number, takeVarint())
    else if (kind === DELIMITED) values.set(number, take(Number(takeVarint())))
    else if (kind === FIXED_64) take(8)
    else if (kind === FIXED_32) take(4)
    else throw new Error(`The message has a field of the unknown kind ${kind}`)
  }

  function bytes(field: number): Bytes {
    const value = values.get(field)
    return value instanceof Uint8Array ? value : new Uint8Array()
  }
  return {
    integer(field) {
      const value = values.get(field)
      return typeof value === 'bigint' ? value : 0n
    },
    bytes,
    text: (field) => new TextDecoder().decode(bytes(field)),
    has: (field) => values.has(field),
  }
}
