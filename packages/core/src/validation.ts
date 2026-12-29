const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/
// A notification that does not fit where it is sent loses the event. In UTF-8, as some
// destinations count bytes, and a webhook URL has room for any name up to this.
const MAX_EVENT_NAME_BYTES = 512
const encoder = new TextEncoder()
const eventNameBytes = new Uint8Array(MAX_EVENT_NAME_BYTES)
// Any of these could pass for the end of the name, or hide text in it.
const WHITESPACE_OR_INVISIBLE = /[\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u
const MAX_REF_ID_LENGTH = 256

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function assertValidToolName(toolName: string): void {
  if (typeof toolName !== 'string' || !TOOL_NAME_PATTERN.test(toolName)) {
    throw new TypeError(
      'Invalid toolName: expected 1 to 64 characters matching /^[a-zA-Z0-9_-]{1,64}$/',
    )
  }
}

export function assertValidEventName(name: string): void {
  if (
    typeof name !== 'string' ||
    name.length === 0 ||
    // Stops where the bytes are full, so the checks below never read a huge name.
    encoder.encodeInto(name, eventNameBytes).read < name.length ||
    // Sending it would replace the broken character, and so name another event type.
    !name.isWellFormed() ||
    WHITESPACE_OR_INVISIBLE.test(name)
  ) {
    throw new TypeError(
      `Invalid event name: expected 1 to ${MAX_EVENT_NAME_BYTES} bytes of UTF-8 without whitespace or invisible characters`,
    )
  }
}

export function assertValidRefId(id: string): void {
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.length > MAX_REF_ID_LENGTH ||
    /\s/.test(id) ||
    hasControlCharacter(id)
  ) {
    throw new TypeError(
      'Invalid EventRef id: expected a non-empty string up to 256 non-whitespace ASCII/printable characters',
    )
  }
}
