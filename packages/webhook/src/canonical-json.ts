function serialize(json: unknown): string {
  if (Array.isArray(json)) {
    return `[${json.map((item) => serialize(item)).join(',')}]`
  }
  if (typeof json !== 'object' || json === null) {
    return JSON.stringify(json)
  }
  const members = Object.keys(json)
    .toSorted()
    .map((name) => `${JSON.stringify(name)}:${serialize((json as Record<string, unknown>)[name])}`)
  return `{${members.join(',')}}`
}

export function canonicalJson(value: unknown): string {
  const text = JSON.stringify(value) as string | undefined
  if (text === undefined) {
    throw new TypeError('canonicalJson: the value has no JSON text')
  }
  return serialize(JSON.parse(text))
}
