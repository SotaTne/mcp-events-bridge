// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and given both sides of the handshake, prologues, payloads and lasting keys.

import type { Bytes } from './bytes'

/** How much longer encrypting makes a message. */
export const TAG_LENGTH = 16

/** Encrypts or decrypts the messages of one direction. Each counts, so none may be left out. */
export interface Cipher {
  encrypt(plaintext: Bytes, associated?: Bytes): Promise<Bytes>
  /** Rejects when the message was changed, or is not the next one. */
  decrypt(ciphertext: Bytes, associated?: Bytes): Promise<Bytes>
}

export async function createCipher(rawKey: Bytes): Promise<Cipher> {
  const { subtle } = crypto
  const key = await subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt', 'decrypt'])
  let count = 0n

  /** Counted before anything is awaited, so messages started at once never share a nonce. */
  function nextParams(associated: Bytes) {
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setBigUint64(4, count)
    count += 1n
    return { name: 'AES-GCM', iv, additionalData: associated }
  }

  return {
    encrypt: async (plaintext, associated = new Uint8Array()) =>
      new Uint8Array(await subtle.encrypt(nextParams(associated), key, plaintext)),
    decrypt: async (ciphertext, associated = new Uint8Array()) =>
      new Uint8Array(await subtle.decrypt(nextParams(associated), key, ciphertext)),
  }
}
