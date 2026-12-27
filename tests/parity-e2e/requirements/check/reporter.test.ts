import { afterEach, expect, it, vi } from 'vitest'
import type { TestModule, Vitest } from 'vitest/node'
import RequirementsReporter from './reporter'

vi.mock('node:fs', () => ({ existsSync: () => true }))
vi.mock('../config', () => ({ source: 'same', untested: {} }))
vi.mock('../official.json', () => ({ default: { source: 'same', ids: ['events:a'] } }))

const exitCode = process.exitCode
afterEach(() => {
  process.exitCode = exitCode
})

/** A saved result in which one scene ran once for each of the states. */
function moduleWith(relativeModuleId: string, title: string, states: string[]): TestModule {
  const tests = states.map((state) => ({
    meta: () => ({ basis: { title, official: ['events:a'] } }),
    result: () => ({ state }),
  }))
  return { relativeModuleId, children: { allTests: () => tests } } as unknown as TestModule
}

it('一部の方式だけ飛ばされた場面も「実行されていない」とみなし、コマンドを失敗させる', () => {
  const logger = { log: vi.fn(), error: vi.fn() }
  const reporter = new RequirementsReporter()
  reporter.onInit({ logger } as unknown as Vitest)
  reporter.onTestRunEnd([
    moduleWith('tests/basics.test.ts', '届く', ['passed', 'skipped', 'passed']),
    moduleWith('requirements/check/reporter.test.ts', '場面ではない', ['passed']),
  ])
  expect(logger.error.mock.calls).toEqual([
    [expect.stringMatching(/「届く」: 実行されていません\n.*events:a: テストも/)],
  ])
  expect(process.exitCode).toBe(1)
})
