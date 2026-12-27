import * as messages from '../messages.ts'

/** Each requirement by its ID, as written in the source. */
export type Requirements = Map<string, string>

/** Reads the requirements out of a `requirements.ts` without running it. */
export function parseRequirements(text: string, prefixes: string[]): Requirements {
  const entries = text.matchAll(/^ {4}'([^']+)': \{\n(.*?)^ {4}\}/gms)
  const requirements = new Map(
    Array.from(entries, ([, id, body]) => [id!, body!] as const).filter(([id]) =>
      prefixes.some((prefix) => id.startsWith(prefix)),
    ),
  )
  if (requirements.size === 0) throw new Error(messages.noneFound(prefixes))
  return requirements
}

export function findChanges(before: Requirements, after: Requirements): string[] {
  const added = [...after.keys()].filter((id) => !before.has(id))
  const removed = [...before.keys()].filter((id) => !after.has(id))
  const changed = [...after].filter(([id, body]) => before.has(id) && before.get(id) !== body)
  return [
    ...added.map(messages.added),
    ...removed.map(messages.removed),
    ...changed.map(([id]) => messages.changed(id)),
  ]
}
