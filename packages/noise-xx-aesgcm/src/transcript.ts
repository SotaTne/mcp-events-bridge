// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and given both sides of the handshake, prologues, payloads and lasting keys.

import { concat, type Bytes } from './bytes'
import { createCipher, type Cipher } from './cipher'

/**
 * What both sides of a handshake have seen so far, and the key that follows from it. When they saw
 * different things, the next `open` rejects. The Noise specification calls it a SymmetricState.
 */
export interface Transcript {
  /** Adds what was sent or received in the open. */
  add(data: Bytes): Promise<void>
  /** Goes on with a key that also takes knowing this secret. */
  addSecret(secret: Bytes): Promise<void>
  /** Encrypts what to send, and adds it. */
  seal(plaintext: Bytes): Promise<Bytes>
  /** Decrypts what was received, and adds it. */
  open(ciphertext: Bytes): Promise<Bytes>
  /** Ends the handshake: a cipher for each direction, that of its initiator first. */
  split(): Promise<[Cipher, Cipher]>
}

const PROTOCOL_NAME = 'Noise_XX_25519_AESGCM_SHA256'

export async function createTranscript(prologue: Bytes): Promise<Transcript> {
  let hash: Bytes = new Uint8Array(32)
  hash.set(new TextEncoder().encode(PROTOCOL_NAME))
  let chainingKey = hash
  let cipher: Cipher | undefined

  async function add(data: Bytes): Promise<void> {
    hash = new Uint8Array(await crypto.subtle.digest('SHA-256', concat(hash, data)))
  }

  function currentCipher(): Cipher {
    if (!cipher) throw new Error('There is no key before the first secret')
    return cipher
  }

  await add(prologue)
  return {
    add,
    async addSecret(secret) {
      const [nextChainingKey, key] = await deriveTwoKeys(chainingKey, secret)
      chainingKey = nextChainingKey
      cipher = await createCipher(key)
    },
    async seal(plaintext) {
      const ciphertext = await currentCipher().encrypt(plaintext, hash)
      await add(ciphertext)
      return ciphertext
    },
    async open(ciphertext) {
      const plaintext = await currentCipher().decrypt(ciphertext, hash)
      await add(ciphertext)
      return plaintext
    },
    async split() {
      const [initiatorKey, responderKey] = await deriveTwoKeys(chainingKey, new Uint8Array())
      return [await createCipher(initiatorKey), await createCipher(responderKey)]
    },
  }
}

/** The HKDF of Noise is the standard one without `info`. */
async function deriveTwoKeys(salt: Bytes, secret: Bytes): Promise<[Bytes, Bytes]> {
  const params = { name: 'HKDF', hash: 'SHA-256', salt, info: new Uint8Array() }
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(params, key, 512)
  return [new Uint8Array(bits, 0, 32), new Uint8Array(bits, 32)]
}
