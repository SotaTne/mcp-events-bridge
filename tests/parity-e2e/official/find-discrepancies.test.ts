import { expect, it } from 'vitest'
import { findDiscrepancies, type Records } from './find-discrepancies'

const source = { repository: 'a/b', commit: 'abc', path: 'requirements.ts', prefixes: ['events:'] }

const settled: Records = {
  source,
  snapshot: { source, ids: ['events:poll:replay', 'events:webhook:signature'] },
  untested: { 'events:webhook:signature': 'SDK が確かめる' },
  scenes: [
    { title: '続きから届く', official: ['events:poll:replay'], ran: true },
    { title: '直れば届く', because: '届かないと困る', ran: true },
  ],
}

it('どの要件にもテストか理由があり、どのテストにも根拠があれば、何も言わない', () => {
  expect(findDiscrepancies(settled)).toEqual([])
})

const [replay, recovery] = settled.scenes as [Records['scenes'][number], Records['scenes'][number]]

it.each<[string, Partial<Records>, string]>([
  [
    '公式の要件に、テストも理由もない',
    { untested: {} },
    'events:webhook:signature: テストも、入れない理由もありません',
  ],
  [
    '入れない理由が空',
    { untested: { 'events:webhook:signature': ' ' } },
    'events:webhook:signature: 入れない理由が空です',
  ],
  [
    'テストがあるのに、入れないと書いてある',
    { untested: { ...settled.untested, 'events:poll:replay': '要らない' } },
    'events:poll:replay: テストがあるのに、入れないと書いてあります',
  ],
  [
    '入れないと書いた要件が、公式にない',
    { untested: { ...settled.untested, 'events:gone': '要らない' } },
    'events:gone: 入れないと書いてありますが、公式の一覧にありません',
  ],
  [
    'テストに書いた要件が、公式にない',
    { scenes: [replay, { title: '書き間違い', official: ['events:typo'], ran: true }] },
    '「書き間違い」: events:typo は公式の一覧にありません',
  ],
  [
    'テストに根拠がない',
    { scenes: [replay, { title: '謎のテスト', ran: true }] },
    '「謎のテスト」: 公式の要件も、ある理由も書いてありません',
  ],
  [
    'ある理由が空',
    { scenes: [replay, { ...recovery, because: '' }] },
    '「直れば届く」: 公式の要件も、ある理由も書いてありません',
  ],
  [
    'テストが飛ばされた',
    { scenes: [replay, { ...recovery, ran: false }] },
    '「直れば届く」: 実行されていません',
  ],
  [
    'リポジトリを変えたのに、一覧を取り直していない',
    { source: { ...source, repository: 'c/d' } },
    '公式の一覧が今の設定と合いません。pnpm --filter parity-e2e-tests update-official で取り直してください',
  ],
  [
    'commit を変えたのに、一覧を取り直していない',
    { source: { ...source, commit: 'def' } },
    '公式の一覧が今の設定と合いません。pnpm --filter parity-e2e-tests update-official で取り直してください',
  ],
  [
    'ファイルの場所を変えたのに、一覧を取り直していない',
    { source: { ...source, path: 'other.ts' } },
    '公式の一覧が今の設定と合いません。pnpm --filter parity-e2e-tests update-official で取り直してください',
  ],
  [
    'id のプレフィックスを変えたのに、一覧を取り直していない',
    { source: { ...source, prefixes: ['tools:'] } },
    '公式の一覧が今の設定と合いません。pnpm --filter parity-e2e-tests update-official で取り直してください',
  ],
])('%s', (_, change, message) => {
  expect(findDiscrepancies({ ...settled, ...change })).toEqual([message])
})

it('飛ばされたテストだけが確かめている要件は、テストがないのと同じ', () => {
  const scenes = [{ ...replay, ran: false }, recovery]
  expect(findDiscrepancies({ ...settled, scenes })).toEqual([
    '「続きから届く」: 実行されていません',
    'events:poll:replay: テストも、入れない理由もありません',
  ])
})
