import { isDeepStrictEqual } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { source, type Source } from '../config.ts'
import * as messages from '../messages.ts'
import { findChanges, parseRequirements } from './parse-requirements.ts'

// Takes the official list again, from the source written in config.ts, and says what changed.
// With --check it changes nothing, and fails if the list is not what the source says.
const snapshotFile = new URL('../official.json', import.meta.url)

async function fetchRequirements({ repository, commit, path, prefixes }: Source) {
  const url = `https://raw.githubusercontent.com/${repository}/${commit}/${path}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(messages.fetchFailed(response.status, url))
  return parseRequirements(await response.text(), prefixes)
}

const previous: unknown = JSON.parse(await readFile(snapshotFile, 'utf8'))
const requirements = await fetchRequirements(source)
const snapshot = { source, ids: [...requirements.keys()] }

if (!process.argv.includes('--check')) {
  const before = await fetchRequirements((previous as typeof snapshot).source)
  await writeFile(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`)
  console.log(messages.fetched(requirements.size, `${source.repository}@${source.commit}`))
  for (const change of findChanges(before, requirements)) console.log(change)
} else if (isDeepStrictEqual(previous, snapshot)) {
  console.log(messages.upToDate(requirements.size))
} else {
  console.error(messages.failed([messages.outdated()]))
  process.exitCode = 1
}
