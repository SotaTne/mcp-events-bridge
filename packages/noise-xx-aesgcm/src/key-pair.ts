// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and given both sides of the handshake, prologues, payloads and lasting keys.

import type { Bytes } from './bytes'

export const PUBLIC_KEY_LENGTH = 32

export async function createKeyPair(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey('X25519', false, ['deriveBits'])) as CryptoKeyPair
}

export async function publicKeyOf({ publicKey }: CryptoKeyPair): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
}

/**
 * The secret only the owners of the two keys know. Rejects for a public key that would make it a
 * known one. The Web Crypto API sees to that.
 */
export async function sharedSecretOf(
  { privateKey }: CryptoKeyPair,
  theirKey: Bytes,
): Promise<Bytes> {
  const publicKey = await crypto.subtle.importKey('raw', theirKey, 'X25519', false, [])
  const params = { name: 'X25519', public: publicKey }
  return new Uint8Array(await crypto.subtle.deriveBits(params, privateKey, 256))
}
