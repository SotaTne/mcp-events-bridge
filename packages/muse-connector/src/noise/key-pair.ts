// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and reduced to what sending a message needs.

import type { Bytes } from '../bytes'

export interface KeyPair {
  privateKey: CryptoKey
  publicKey: Bytes
}

export async function createKeyPair(): Promise<KeyPair> {
  const pair = (await crypto.subtle.generateKey('X25519', false, ['deriveBits'])) as CryptoKeyPair
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { privateKey: pair.privateKey, publicKey }
}

/** Rejects for a public key that would make the secret a known one. The Web Crypto API sees to it. */
export async function sharedSecretOf({ privateKey }: KeyPair, publicKey: Bytes): Promise<Bytes> {
  const theirs = await crypto.subtle.importKey('raw', publicKey, 'X25519', false, [])
  const params = { name: 'X25519', public: theirs }
  return new Uint8Array(await crypto.subtle.deriveBits(params, privateKey, 256))
}
