// Everything the requirements commands print. One function for each message.

export const summary = (tested: number, untested: number) =>
  `Requirements: ${tested} tested, ${untested} untested on purpose`
export const failed = (discrepancies: string[]) =>
  ['Requirements check failed', ...discrepancies].join('\n  ')

export const noResults = () => 'No test results. Run: pnpm test'
export const outdated = () => 'Outdated official.json. Run: pnpm requirements:update'
export const notRun = (title: string) => `Not run: ${title}`
export const noBasis = (title: string) => `No requirement or reason: ${title}`
export const unknownId = (id: string, usedIn: string) => `Unknown requirement: ${id} (${usedIn})`
export const notTested = (id: string) => `Not tested: ${id}`
export const testedAfterAll = (id: string) => `Tested, but listed as untested: ${id}`
export const emptyReason = (id: string) => `Empty reason: ${id}`

export const fetched = (count: number, from: string) => `Fetched ${count} requirements from ${from}`
export const fetchFailed = (status: number, url: string) => `Fetch failed: ${status} ${url}`
export const noneFound = (prefixes: string[]) => `No requirements found: ${prefixes.join(', ')}`
export const added = (id: string) => `Added: ${id}`
export const removed = (id: string) => `Removed: ${id}`
export const changed = (id: string) => `Changed: ${id}`
