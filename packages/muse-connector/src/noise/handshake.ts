// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and reduced to what sending a message needs.

import { concat, type Bytes } from '../bytes'
import type { Cipher } from './cipher'
import { createKeyPair, sharedSecretOf } from './key-pair'
import { createTranscript } from './transcript'

/** Encrypts what goes to the other side, and decrypts what comes from it. */
interface Channel {
  encrypt(plaintext: Bytes): ReturnType<Cipher['encrypt']>
  decrypt(ciphertext: Bytes): ReturnType<Cipher['decrypt']>
}

export interface Handshake {
  /** To send first. */
  opening: Bytes
  /**
   * Takes the answer to the opening. The channel works once `closing` is sent. Rejects when the
   * answer does not fit the opening.
   */
  finish(answer: Bytes): Promise<{ closing: Bytes; channel: Channel }>
}

const KEY_LENGTH = 32
const SEALED_KEY_LENGTH = KEY_LENGTH + 16

/**
 * Starts the `XX` handshake of the Noise Protocol. It does not say who the other side is: like the
 * original, this leaves that to TLS and to the token the connection was opened with.
 */
export async function startHandshake(): Promise<Handshake> {
  const transcript = await createTranscript()
  const ephemeral = await createKeyPair()
  await transcript.add(ephemeral.publicKey)
  await transcript.add(new Uint8Array()) // The opening has an empty payload, not encrypted yet.
  return {
    opening: ephemeral.publicKey,
    async finish(answer) {
      const theirEphemeral = answer.slice(0, KEY_LENGTH)
      await transcript.add(theirEphemeral)
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirEphemeral))
      const theirStatic = await transcript.open(
        answer.slice(KEY_LENGTH, KEY_LENGTH + SEALED_KEY_LENGTH),
      )
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirStatic))
      await transcript.open(answer.slice(KEY_LENGTH + SEALED_KEY_LENGTH))

      const own = await createKeyPair()
      const sealedKey = await transcript.seal(own.publicKey)
      await transcript.addSecret(await sharedSecretOf(own, theirEphemeral))
      const closing = concat(sealedKey, await transcript.seal(new Uint8Array()))
      const [outgoing, incoming] = await transcript.split()
      return {
        closing,
        channel: {
          encrypt: (plaintext) => outgoing.encrypt(plaintext),
          decrypt: (ciphertext) => incoming.decrypt(ciphertext),
        },
      }
    },
  }
}
