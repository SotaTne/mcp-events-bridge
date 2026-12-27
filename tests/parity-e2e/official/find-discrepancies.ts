import type { Source } from './parse-requirements.ts'

export interface Scene {
  title: string
  /** The official requirements it shows to be met. */
  official?: string[]
  /** Why it is here although no official requirement asks for it. */
  because?: string
  ran: boolean
}

export interface Records {
  /** Where the official requirements are to be taken from. */
  source: Source
  /** The official requirements, and where they were taken from. */
  snapshot: { source: Source; ids: string[] }
  /** Official requirements left untested on purpose, and why. */
  untested: Record<string, string>
  scenes: Scene[]
}

const isBlank = (text = '') => text.trim() === ''

/**
 * What nobody has accounted for. An official requirement needs a test that ran or a reason not to
 * have one, and a test needs a requirement or a reason of its own. It cannot tell whether a test
 * really shows what it claims.
 */
export function findDiscrepancies({ source, snapshot, untested, scenes }: Records): string[] {
  const known = new Set(snapshot.ids)
  const tested = new Set(scenes.flatMap(({ official = [], ran }) => (ran ? official : [])))

  return [
    ...(JSON.stringify(source) === JSON.stringify(snapshot.source)
      ? []
      : [
          '公式の一覧が今の設定と合いません。pnpm --filter parity-e2e-tests update-official で取り直してください',
        ]),
    ...scenes.flatMap(({ title, official = [], because, ran }) => [
      ...(ran ? [] : [`「${title}」: 実行されていません`]),
      ...(official.length === 0 && isBlank(because)
        ? [`「${title}」: 公式の要件も、ある理由も書いてありません`]
        : []),
      ...official
        .filter((id) => !known.has(id))
        .map((id) => `「${title}」: ${id} は公式の一覧にありません`),
    ]),
    ...snapshot.ids
      .filter((id) => !tested.has(id) && untested[id] === undefined)
      .map((id) => `${id}: テストも、入れない理由もありません`),
    ...Object.entries(untested).flatMap(([id, reason]) => {
      if (!known.has(id)) return [`${id}: 入れないと書いてありますが、公式の一覧にありません`]
      if (tested.has(id)) return [`${id}: テストがあるのに、入れないと書いてあります`]
      return isBlank(reason) ? [`${id}: 入れない理由が空です`] : []
    }),
  ]
}
