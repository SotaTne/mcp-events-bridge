import type { Reporter, TestModule, TestSpecification, Vitest } from 'vitest/node'
import requirements from './requirements.json' with { type: 'json' }
import { findDiscrepancies, type Scene } from './find-discrepancies'
import { source, untested } from './config'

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

/** Fails a run in which an official requirement or a test is not accounted for. */
export class RequirementsReporter implements Reporter {
  #vitest!: Vitest
  #ranEverything = false

  onInit(vitest: Vitest) {
    this.#vitest = vitest
  }

  async onTestRunStart(specifications: readonly TestSpecification[]) {
    const all = await this.#vitest.globTestSpecifications()
    this.#ranEverything =
      specifications.length === all.length && !this.#vitest.getGlobalTestNamePattern()
  }

  onTestRunEnd(modules: readonly TestModule[]) {
    const { logger } = this.#vitest
    if (!this.#ranEverything) {
      logger.log('公式の要件: 一部だけを動かしたので、過不足は確かめていません')
      return
    }
    const scenes = scenesIn(modules)
    const discrepancies = findDiscrepancies({ source, snapshot: requirements, untested, scenes })
    if (discrepancies.length > 0) {
      logger.error(['公式の要件との過不足があります', ...discrepancies].join('\n  '))
      process.exitCode = 1
      return
    }
    const leftOut = Object.keys(untested).length
    logger.log(
      `公式の要件: ${requirements.ids.length} 個のうち ${requirements.ids.length - leftOut} 個をテストし、${leftOut} 個は理由を書いて入れていません`,
    )
  }
}
