const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/
const EVENT_NAME_PATTERN = /^[a-zA-Z0-9._:/-]{1,128}$/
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
  if (typeof name !== 'string' || !EVENT_NAME_PATTERN.test(name)) {
    throw new TypeError(
      'Invalid event name: expected 1 to 128 characters matching /^[a-zA-Z0-9._:/-]{1,128}$/',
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
