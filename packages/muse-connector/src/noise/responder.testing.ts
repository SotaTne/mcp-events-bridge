import { concat, type Bytes } from '../bytes'
import type { Cipher } from './cipher'
import { sharedSecretOf, type KeyPair } from './key-pair'
import { createTranscript } from './transcript'

interface ResponderOptions {
  ephemeral: KeyPair
  own: KeyPair
  prologue?: Bytes
  payload?: Bytes
}

/** The other side of a handshake, as Muse is. The tests hold it to the public test vectors. */
export async function answerHandshake(
  opening: Bytes,
  { ephemeral, own, prologue, payload = new Uint8Array() }: ResponderOptions,
) {
  const transcript = await createTranscript(prologue)
  const theirEphemeral = opening.slice(0, 32)
  await transcript.add(theirEphemeral)
  await transcript.add(opening.slice(32))
  await transcript.add(ephemeral.publicKey)
  await transcript.addSecret(await sharedSecretOf(ephemeral, theirEphemeral))
  const sealedKey = await transcript.seal(own.publicKey)
  await transcript.addSecret(await sharedSecretOf(own, theirEphemeral))
  return {
    answer: concat(ephemeral.publicKey, sealedKey, await transcript.seal(payload)),
    async finish(closing: Bytes): Promise<{ payload: Bytes; incoming: Cipher; outgoing: Cipher }> {
      const theirStatic = await transcript.open(closing.slice(0, 48))
      await transcript.addSecret(await sharedSecretOf(ephemeral, theirStatic))
      const theirPayload = await transcript.open(closing.slice(48))
      const [incoming, outgoing] = await transcript.split()
      return { payload: theirPayload, incoming, outgoing }
    },
  }
}
