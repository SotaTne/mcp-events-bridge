import { expect, it } from 'vitest'
import * as messages from '../messages'
import { findDiscrepancies } from './find-discrepancies'

const source = { repository: 'a/b', commit: 'abc', path: 'requirements.ts', prefixes: ['events:'] }

// 壊れて何も言わなくなっても、誰も気づけない。何も漏れていない場合は、CI で本物の記録が確かめている。
it('漏れや食い違いを、すべて報告する', () => {
  const discrepancies = findDiscrepancies({
    source: { ...source, commit: 'def' },
    official: {
      source,
      ids: ['tested', 'left out', 'partly skipped', 'forgotten', 'both', 'no reason'],
    },
    untested: {
      'left out': 'SDK が確かめる',
      gone: '要らない',
      both: '要らない',
      'no reason': ' ',
    },
    runs: [
      { title: '要件がある', meets: ['tested', 'both'], skipped: false },
      { title: '理由がある', because: '届かないと困る', skipped: false },
      { title: '一部だけ飛ばされた', meets: ['partly skipped'], skipped: true },
      { title: '一部だけ飛ばされた', meets: ['partly skipped'], skipped: false },
      { title: '根拠がない', because: '', skipped: false },
      { title: '書き間違い', meets: ['typo'], skipped: false },
    ],
  })
  expect(discrepancies).toEqual([
    messages.outdated(),
    messages.notRun('一部だけ飛ばされた'),
    messages.noBasis('根拠がない'),
    messages.unknownId('typo', '書き間違い'),
    messages.notTested('partly skipped'),
    messages.notTested('forgotten'),
    messages.unknownId('gone', 'config.ts'),
    messages.testedAfterAll('both'),
    messages.emptyReason('no reason'),
  ])
})
