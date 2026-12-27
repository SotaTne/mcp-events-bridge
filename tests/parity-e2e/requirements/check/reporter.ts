import { existsSync } from 'node:fs'
import type { Reporter, TestModule, Vitest } from 'vitest/node'
import official from '../official.json' with { type: 'json' }
import { source, untested } from '../config'
import { findDiscrepancies, type Scene } from './find-discrepancies'

/** Where Vitest's blob reporter saves by default. */
const savedResults = new URL('../../.vitest/blob', import.meta.url)

const isScene = ({ relativeModuleId }: TestModule) => relativeModuleId.startsWith('tests/')

/** One per title, though each ran once for every way. */
function scenesIn(modules: readonly TestModule[]): Scene[] {
  const scenes = new Map<string, Scene>()
  for (const module of modules.filter(isScene)) {
    for (const test of module.children.allTests()) {
      const { basis } = test.meta()
      const title = basis?.title ?? test.name
      const ran = test.result().state !== 'skipped' && scenes.get(title)?.ran !== false
      scenes.set(title, { title, ...basis, ran })
    }
  }
  return [...scenes.values()]
}

/** Reads the results `pnpm test` saved, and fails if a requirement or a scene is unaccounted for. */
export default class RequirementsReporter implements Reporter {
  #vitest!: Vitest

  // Vitest reads the results before `onInit`, and says only that a folder is missing.
  constructor() {
    if (!existsSync(savedResults)) {
      throw new Error('テストの結果がありません。先に pnpm test を動かしてください')
    }
  }

  onInit(vitest: Vitest) {
    this.#vitest = vitest
  }

  onTestRunEnd(modules: readonly TestModule[]) {
    const { logger } = this.#vitest
    const scenes = scenesIn(modules)
    const discrepancies = findDiscrepancies({ source, snapshot: official, untested, scenes })
    if (discrepancies.length > 0) {
      logger.error(['公式の要件との過不足があります', ...discrepancies].join('\n  '))
      process.exitCode = 1
      return
    }
    const total = official.ids.length
    const leftOut = Object.keys(untested).length
    logger.log(
      `公式の要件: ${total} 個のうち ${total - leftOut} 個をテストし、${leftOut} 個は理由を書いて入れていません`,
    )
  }
}
