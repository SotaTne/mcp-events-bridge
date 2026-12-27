import c from 'tinyrainbow'

// Everything the requirements commands print, in the form and colours of Vitest. One function for
// each message.

const row = (content: string) => `\n${c.dim(' Requirements ')} ${content}\n`

export const summary = (tested: number, untested: number) =>
  row(
    c.bold(c.green(`${tested} tested`)) +
      c.dim(' | ') +
      c.yellow(`${untested} untested`) +
      c.gray(` (${tested + untested})`),
  )
export const failed = (discrepancies: string[]) =>
  [
    '',
    ...discrepancies.map((text) => `${c.bold(c.black(c.bgRed(' FAIL ')))} ${c.red(text)}`),
    row(c.bold(c.red(`${discrepancies.length} failed`))),
  ].join('\n')

export const noResults = () => 'No test results. Run: pnpm test'
export const outdated = () => 'Outdated official.json. Run: pnpm requirements:update'
export const notRun = (title: string) => `Not run: ${title}`
export const noBasis = (title: string) => `No requirement or reason: ${title}`
export const unknownId = (id: string, usedIn: string) => `Unknown requirement: ${id} (${usedIn})`
export const notTested = (id: string) => `Not tested: ${id}`
export const testedAfterAll = (id: string) => `Tested, but listed as untested: ${id}`
export const emptyReason = (id: string) => `Empty reason: ${id}`

export const fetched = (count: number, from: string) =>
  row(c.bold(c.green(`${count} fetched`)) + c.gray(` (${from})`))
export const upToDate = (count: number) => row(c.bold(c.green(`${count} up to date`)))
export const fetchFailed = (status: number, url: string) => `Fetch failed: ${status} ${url}`
export const noneFound = (prefixes: string[]) => `No requirements found: ${prefixes.join(', ')}`
export const added = (id: string) => c.green(`Added: ${id}`)
export const removed = (id: string) => c.red(`Removed: ${id}`)
export const changed = (id: string) => c.yellow(`Changed: ${id}`)
