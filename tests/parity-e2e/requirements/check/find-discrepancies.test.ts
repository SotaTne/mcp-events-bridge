import { expect, it } from 'vitest'
import { findDiscrepancies } from './find-discrepancies'

const source = { repository: 'a/b', commit: 'abc', path: 'requirements.ts', prefixes: ['events:'] }

// 壊れて何も言わなくなっても、誰も気づけない。何も漏れていない場合は、CI で本物の記録が確かめている。
it('漏れや食い違いを、すべて報告する', () => {
  const discrepancies = findDiscrepancies({
    source: { ...source, commit: 'def' },
    snapshot: {
      source,
      ids: ['tested', 'left out', 'only skipped', 'forgotten', 'both', 'no reason'],
    },
    untested: {
      'left out': 'SDK が確かめる',
      gone: '要らない',
      both: '要らない',
      'no reason': ' ',
    },
    scenes: [
      { title: '要件がある', official: ['tested', 'both'], ran: true },
      { title: '理由がある', because: '届かないと困る', ran: true },
      { title: '飛ばされた', official: ['only skipped'], ran: false },
      { title: '根拠がない', because: '', ran: true },
      { title: '書き間違い', official: ['typo'], ran: true },
    ],
  })
  expect(discrepancies).toEqual([
    '公式の一覧が今の設定と合いません。pnpm requirements:update で取り直してください',
    '「飛ばされた」: 実行されていません',
    '「根拠がない」: 公式の要件も、ある理由も書いてありません',
    '「書き間違い」: typo は公式の一覧にありません',
    'only skipped: テストも、入れない理由もありません',
    'forgotten: テストも、入れない理由もありません',
    'gone: 入れないと書いてありますが、公式の一覧にありません',
    'both: テストがあるのに、入れないと書いてあります',
    'no reason: 入れない理由が空です',
  ])
})
