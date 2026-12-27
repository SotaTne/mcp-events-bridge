import { readFile, writeFile } from 'node:fs/promises'
import { source, type Source } from '../config.ts'
import * as messages from '../messages.ts'
import { findChanges, parseRequirements } from './parse-requirements.ts'

// Takes the official list again, from the source written in config.ts, and says what changed.

const snapshotFile = new URL('../official.json', import.meta.url)

async function fetchRequirements({ repository, commit, path, prefixes }: Source) {
  const url = `https://raw.githubusercontent.com/${repository}/${commit}/${path}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(messages.fetchFailed(response.status, url))
  return parseRequirements(await response.text(), prefixes)
}

const previous = JSON.parse(await readFile(snapshotFile, 'utf8')) as { source: Source }
const [before, after] = await Promise.all([previous.source, source].map(fetchRequirements))
const snapshot = { source, ids: [...after!.keys()] }
await writeFile(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`)

console.log(messages.fetched(after!.size, `${source.repository}@${source.commit}`))
for (const change of findChanges(before!, after!)) console.log(change)
