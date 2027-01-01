const encoder = new TextEncoder()

interface KeyedHashOptions {
  masterSecret: string
  /** Each has a key of its own, so what one of them gives away says nothing about the other. */
  purpose: 'webhook signing' | 'webhook host'
}

/** HMAC-SHA256 of the text, with a key that HKDF makes from the master secret for this purpose. */
export async function keyedHashOf(
  text: string,
  { masterSecret, purpose }: KeyedHashOptions,
): Promise<Uint8Array> {
  const { subtle } = crypto
  const master = await subtle.importKey('raw', encoder.encode(masterSecret), 'HKDF', false, [
    'deriveKey',
  ])
  const key = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      // Not needed, as the master secret is random already.
      salt: new Uint8Array(),
      info: encoder.encode(`mcp-events-polyfill ${purpose}`),
    },
    master,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  )
  return new Uint8Array(await subtle.sign('HMAC', key, encoder.encode(text)))
}
