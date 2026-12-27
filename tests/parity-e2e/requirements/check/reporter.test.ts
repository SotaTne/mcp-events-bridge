import { afterEach, expect, it, vi } from 'vitest'
import type { TestModule, Vitest } from 'vitest/node'
import * as messages from '../messages'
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
    meta: () => ({ basis: { title, meets: ['events:a'] } }),
    result: () => ({ state }),
  }))
  return { relativeModuleId, children: { allTests: () => tests } } as unknown as TestModule
}

it('漏れがあれば、それを表示してコマンドを失敗させる', () => {
  const logger = { log: vi.fn(), error: vi.fn() }
  const reporter = new RequirementsReporter()
  reporter.onInit({ logger } as unknown as Vitest)
  reporter.onTestRunEnd([
    moduleWith('tests/basics.test.ts', '届く', ['passed', 'skipped', 'passed']),
    moduleWith('requirements/check/reporter.test.ts', '場面ではない', ['passed']),
  ])
  expect(logger.error.mock.calls).toEqual([
    [messages.failed([messages.notRun('届く'), messages.notTested('events:a')])],
  ])
  expect(process.exitCode).toBe(1)
})
