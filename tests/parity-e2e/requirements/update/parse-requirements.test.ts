import { expect, it } from 'vitest'
import { findChanges, parseRequirements } from './parse-requirements'

const source = (entries: Record<string, string>) => `
export const REQUIREMENTS = {
${Object.entries(entries)
  .map(
    ([id, behavior]) =>
      `    '${id}': {\n        ...CELLS,\n        behavior: '${behavior}'\n    },`,
  )
  .join('\n')}
};
`

const prefixes = ['events:', 'typescript:events:']

it('プレフィックスの合う要件だけを、id と中身で読み取る', () => {
  const found = parseRequirements(
    source({ 'tools:call': 'A', 'events:poll:replay': 'B', 'typescript:events:errors': 'C' }),
    prefixes,
  )
  expect([...found.keys()]).toEqual(['events:poll:replay', 'typescript:events:errors'])
  expect(found.get('events:poll:replay')).toContain("behavior: 'B'")
})

it('書き方やプレフィックスが変わって 1 つも読み取れなければ、要件がなくなったとはみなさない', () => {
  expect(() => parseRequirements('export const REQUIREMENTS = load()', prefixes)).toThrow(
    'No requirements',
  )
})

it('増えた、消えた、中身が変わった要件がわかる', () => {
  const before = parseRequirements(
    source({ 'events:a': '1', 'events:b': '1', 'events:c': '1' }),
    prefixes,
  )
  const after = parseRequirements(
    source({ 'events:a': '1', 'events:b': '2', 'events:d': '1' }),
    prefixes,
  )
  expect(findChanges(before, after)).toEqual([
    '増えた: events:d',
    '消えた: events:c',
    '変わった: events:b',
  ])
})
