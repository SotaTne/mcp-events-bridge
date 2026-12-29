/** 128 bits of the text's SHA-256, in hex. The same text always gets the same, in any process. */
export async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  // Without Node 24, this can be `new Uint8Array(digest, 0, 16).toHex()`.
  const bytes = Array.from(new Uint8Array(digest, 0, 16))
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
