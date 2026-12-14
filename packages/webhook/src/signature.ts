const SECRET_PREFIX = 'whsec_'
const PADDED_BASE64 = /^(?:[\d+/A-Za-z]{4})*(?:[\d+/A-Za-z]{2}==|[\d+/A-Za-z]{3}=)?$/
const encoder = new TextEncoder()

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte)
  }
  return btoa(binary)
}

function randomBytes(length: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}

async function hmacSignatures(
  secrets: readonly Uint8Array[],
  webhookId: string,
  timestampSeconds: number,
  body: string,
): Promise<string[]> {
  const content = encoder.encode(`${webhookId}.${timestampSeconds}.${body}`)
  return Promise.all(
    secrets.map(async (secret) => {
      const key = await globalThis.crypto.subtle.importKey(
        'raw',
        new Uint8Array(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      )
      return toBase64(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, content)))
    }),
  )
}

export function parseWebhookSecret(secret: string): Uint8Array | undefined {
  if (!secret.startsWith(SECRET_PREFIX)) return undefined
  const encoded = secret.slice(SECRET_PREFIX.length)
  if (!PADDED_BASE64.test(encoded)) return undefined
  const bytes = Uint8Array.from(atob(encoded), (char) => char.codePointAt(0)!)
  return bytes.length >= 24 && bytes.length <= 64 ? bytes : undefined
}

export function generateWebhookSecret(): string {
  return `${SECRET_PREFIX}${toBase64(randomBytes(32))}`
}

export async function signWebhook(
  secrets: readonly Uint8Array[],
  webhookId: string,
  timestampSeconds: number,
  body: string,
): Promise<string> {
  const signatures = await hmacSignatures(secrets, webhookId, timestampSeconds, body)
  return signatures.map((signature) => `v1,${signature}`).join(' ')
}

export async function verifyWebhookSignature(
  secrets: readonly Uint8Array[],
  webhookId: string,
  timestampSeconds: number,
  rawBody: string,
  signatureHeader: string,
): Promise<boolean> {
  const expected = await hmacSignatures(secrets, webhookId, timestampSeconds, rawBody)
  const received = signatureHeader
    .split(' ')
    .filter((entry) => entry.startsWith('v1,'))
    .map((entry) => entry.slice('v1,'.length))
  return received.some((signature) =>
    expected.some((candidate) => timingSafeEqualString(signature, candidate)),
  )
}

export function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.codePointAt(index)! ^ b.codePointAt(index)!
  }
  return difference === 0
}
