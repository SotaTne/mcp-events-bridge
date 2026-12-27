import { existsSync } from 'node:fs'
import type { Reporter, TestCase, TestModule, Vitest } from 'vitest/node'
import official from '../official.json' with { type: 'json' }
import { source, untested } from '../config'
import * as messages from '../messages'
import { findDiscrepancies, type SceneRun } from './find-discrepancies'

/** Where Vitest's blob reporter saves by default. */
const savedResults = new URL('../../.vitest/blob', import.meta.url)

const isScene = ({ relativeModuleId }: TestModule) => relativeModuleId.startsWith('tests/')

const runOf = (test: TestCase): SceneRun => ({
  title: test.name,
  ...test.meta().basis,
  skipped: test.result().state === 'skipped',
})

/** Reads the results `pnpm test` saved, and fails if a requirement or a scene is unaccounted for. */
export default class RequirementsReporter implements Reporter {
  #vitest!: Vitest

  // Vitest reads the results before `onInit`, and says only that a folder is missing.
  constructor() {
    if (!existsSync(savedResults)) throw new Error(messages.noResults())
  }

  onInit(vitest: Vitest) {
    this.#vitest = vitest
  }

  onTestRunEnd(modules: readonly TestModule[]) {
    const { logger } = this.#vitest
    const runs = modules
      .filter(isScene)
      .flatMap(({ children }) => Array.from(children.allTests(), runOf))
    const discrepancies = findDiscrepancies({ source, official, untested, runs })
    if (discrepancies.length > 0) {
      logger.error(messages.failed(discrepancies))
      process.exitCode = 1
      return
    }
    const untestedCount = Object.keys(untested).length
    logger.log(messages.summary(official.ids.length - untestedCount, untestedCount))
  }
}
