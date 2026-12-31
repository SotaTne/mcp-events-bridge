import type { Bytes } from 'noise-xx-aesgcm'

export type { Bytes }

export const utf8 = (text: string): Bytes => new TextEncoder().encode(text)

export function concat(...parts: Bytes[]): Bytes {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length
  }
  return joined
}
