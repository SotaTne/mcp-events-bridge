// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript and the standard Web Crypto API,
// and given both sides of the handshake, prologues, payloads and lasting keys.

import { concat, type Bytes } from './bytes'
import { TAG_LENGTH, type Cipher } from './cipher'
import { createKeyPair, PUBLIC_KEY_LENGTH, publicKeyOf, sharedSecretOf } from './key-pair'
import { createTranscript } from './transcript'

export interface MessageOptions {
  /** Something to send along with the message. */
  payload?: Bytes
}

export interface HandshakeOptions extends MessageOptions {
  /**
   * An X25519 key pair to be recognized by, as `crypto.subtle.generateKey` makes it. Default: a new
   * one, so the other side cannot tell who this is.
   */
  keyPair?: CryptoKeyPair
  /** What both sides must have in common already. The handshake fails when it is not the same. */
  prologue?: Bytes
}

/**
 * Encrypts what goes to the other side, and decrypts what comes from it. Messages must arrive in the
 * order they were encrypted, none left out. The channel is of no use once `decrypt` has rejected.
 */
export interface Channel {
  /** @throws {Error} when the message is over 65,519 bytes. The channel still works then. */
  encrypt(plaintext: Bytes): Promise<Bytes>
  /** Rejects when the message was changed, or is not the next one. */
  decrypt(ciphertext: Bytes): Promise<Bytes>
}

/** What the last message of the other side brought. */
export interface FinishedHandshake {
  channel: Channel
  /**
   * The public key of the other side, who has proved to own it. Compare it with the one you expect:
   * the handshake succeeds with anyone.
   */
  theirKey: Bytes
  /** What the other side sent along. Empty when it sent nothing. */
  payload: Bytes
}

export interface StartedHandshake {
  /** To send first. Its payload is not encrypted. */
  opening: Bytes
  /**
   * Takes the answer to the opening. Send `closing` before anything the channel encrypts. Rejects
   * when the answer does not fit the opening. Start a new handshake then.
   */
  finish(answer: Bytes, options?: MessageOptions): Promise<FinishedHandshake & { closing: Bytes }>
}

export interface AnsweredHandshake {
  /** To send back. Whoever sent the opening can read its payload. */
  answer: Bytes
  /** What came along with the opening. Anyone may have read or changed it. */
  payload: Bytes
  /** Takes the closing. Rejects when it does not fit the answer. */
  finish(closing: Bytes): Promise<FinishedHandshake>
}

const EMPTY: Bytes = new Uint8Array()
const SEALED_KEY_LENGTH = PUBLIC_KEY_LENGTH + TAG_LENGTH

/** As the Noise specification says. */
const MAX_MESSAGE_LENGTH = 65_535

/** Connects to someone who calls `answerHandshake`. */
export async function startHandshake({
  keyPair,
  prologue = EMPTY,
  payload = EMPTY,
}: HandshakeOptions = {}): Promise<StartedHandshake> {
  const transcript = await createTranscript(prologue)
  const ephemeral = await createKeyPair()
  const ephemeralKey = await publicKeyOf(ephemeral)
  await transcript.add(ephemeralKey)
  await transcript.add(payload)
  return {
    opening: messageOf(ephemeralKey, payload),
    async finish(answer, { payload: closingPayload = EMPTY } = {}) {
      const theirEphemeral = answer.slice(0, PUBLIC_KEY_LENGTH)
      const sealedKey = answer.slice(PUBLIC_KEY_LENGTH, PUBLIC_KEY_LENGTH + SEALED_KEY_LENGTH)
      const sealedPayload = answer.slice(PUBLIC_KEY_LENGTH + SEALED_KEY_LENGTH)
      await transcript.add(theirEphemeral)
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirEphemeral))
      const theirKey = await transcript.open(sealedKey)
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirKey))
      const theirPayload = await transcript.open(sealedPayload)

      const own = keyPair ?? (await createKeyPair())
      const ownSealedKey = await transcript.seal(await publicKeyOf(own))
      await transcript.addSecret(await sharedSecretOf(own, theirEphemeral))
      const closing = messageOf(ownSealedKey, await transcript.seal(closingPayload))
      const [outgoing, incoming] = await transcript.split()
      return { closing, channel: channelOf(outgoing, incoming), theirKey, payload: theirPayload }
    },
  }
}

/** Answers someone who called `startHandshake`, given their opening. */
export async function answerHandshake(
  opening: Bytes,
  { keyPair, prologue = EMPTY, payload = EMPTY }: HandshakeOptions = {},
): Promise<AnsweredHandshake> {
  const transcript = await createTranscript(prologue)
  const theirEphemeral = opening.slice(0, PUBLIC_KEY_LENGTH)
  const openingPayload = opening.slice(PUBLIC_KEY_LENGTH)
  await transcript.add(theirEphemeral)
  await transcript.add(openingPayload)

  const ephemeral = await createKeyPair()
  const ephemeralKey = await publicKeyOf(ephemeral)
  await transcript.add(ephemeralKey)
  await transcript.addSecret(await sharedSecretOf(ephemeral, theirEphemeral))
  const own = keyPair ?? (await createKeyPair())
  const ownSealedKey = await transcript.seal(await publicKeyOf(own))
  await transcript.addSecret(await sharedSecretOf(own, theirEphemeral))
  return {
    answer: messageOf(ephemeralKey, ownSealedKey, await transcript.seal(payload)),
    payload: openingPayload,
    async finish(closing) {
      const theirKey = await transcript.open(closing.slice(0, SEALED_KEY_LENGTH))
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirKey))
      const theirPayload = await transcript.open(closing.slice(SEALED_KEY_LENGTH))
      const [incoming, outgoing] = await transcript.split()
      return { channel: channelOf(outgoing, incoming), theirKey, payload: theirPayload }
    },
  }
}

function channelOf(outgoing: Cipher, incoming: Cipher): Channel {
  return {
    async encrypt(plaintext) {
      // Before the cipher counts it, or the other side would wait for a message that never comes.
      assertLength(plaintext.length + TAG_LENGTH)
      return outgoing.encrypt(plaintext)
    },
    decrypt: (ciphertext) => incoming.decrypt(ciphertext),
  }
}

function messageOf(...parts: Bytes[]): Bytes {
  const message = concat(...parts)
  assertLength(message.length)
  return message
}

function assertLength(length: number): void {
  if (length > MAX_MESSAGE_LENGTH) {
    throw new Error(`The message is too long: ${length} bytes, over ${MAX_MESSAGE_LENGTH}`)
  }
}
