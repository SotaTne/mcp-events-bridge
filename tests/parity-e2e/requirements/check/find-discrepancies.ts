import type { Source } from '../config'
import * as messages from '../messages'

/** One run of a scene, which runs once for every way. */
export interface SceneRun {
  title: string
  /** The official requirements it shows to be met. */
  meets?: string[]
  /** Why it is here although no official requirement asks for it. */
  because?: string
  skipped: boolean
}

export interface Records {
  /** Where the official requirements are to be taken from. */
  source: Source
  /** The official requirements, and where they were taken from. */
  official: { source: Source; ids: string[] }
  /** Official requirements left untested on purpose, and why. */
  untested: Record<string, string>
  runs: SceneRun[]
}

const isBlank = (text = '') => text.trim() === ''

/** One per title. A scene skipped in only one of its ways counts as skipped. */
function scenesOf(runs: SceneRun[]): SceneRun[] {
  const scenes = new Map<string, SceneRun>()
  for (const run of runs) {
    const skipped = run.skipped || scenes.get(run.title)?.skipped === true
    scenes.set(run.title, { ...run, skipped })
  }
  return [...scenes.values()]
}

/**
 * What nobody has accounted for. An official requirement needs a test that ran or a reason not to
 * have one, and a test needs a requirement or a reason of its own. It cannot tell whether a test
 * really shows what it claims.
 */
export function findDiscrepancies({ source, official, untested, runs }: Records): string[] {
  const scenes = scenesOf(runs)
  const known = new Set(official.ids)
  const tested = new Set(scenes.flatMap(({ meets = [], skipped }) => (skipped ? [] : meets)))

  return [
    ...(JSON.stringify(source) === JSON.stringify(official.source) ? [] : [messages.outdated()]),
    ...scenes.flatMap(({ title, meets = [], because, skipped }) => [
      ...(skipped ? [messages.notRun(title)] : []),
      ...(meets.length === 0 && isBlank(because) ? [messages.noBasis(title)] : []),
      ...meets.filter((id) => !known.has(id)).map((id) => messages.unknownId(id, title)),
    ]),
    ...official.ids
      .filter((id) => !tested.has(id) && untested[id] === undefined)
      .map(messages.notTested),
    ...Object.entries(untested).flatMap(([id, reason]) => {
      if (!known.has(id)) return [messages.unknownId(id, 'config.ts')]
      if (tested.has(id)) return [messages.testedAfterAll(id)]
      return isBlank(reason) ? [messages.emptyReason(id)] : []
    }),
  ]
}
