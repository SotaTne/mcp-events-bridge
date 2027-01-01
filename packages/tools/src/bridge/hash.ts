/** 128 bits of the text's SHA-256, in hex. The same text always gets the same, in any process. */
export async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return shortHexOf(new Uint8Array(digest))
}

/** The first 128 bits, in hex. */
export function shortHexOf(digest: Uint8Array): string {
  // Without Node 24, this can be `digest.subarray(0, 16).toHex()`.
  const bytes = Array.from(digest.subarray(0, 16))
  return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
