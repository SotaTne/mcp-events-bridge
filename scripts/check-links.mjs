// Fails when a relative link in a Markdown file leads nowhere.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const withoutCode = (file) => readFileSync(file, 'utf8').replace(/^```.*?^```/gms, '')

/** The anchor GitHub gives a heading. */
const anchorOf = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, '')
    .replaceAll(' ', '-')

const anchorsIn = (file) =>
  Array.from(withoutCode(file).matchAll(/^#+ (.+)$/gm), ([, heading]) => anchorOf(heading))

function leadsSomewhere(file, link) {
  const [path, anchor] = link.split('#')
  const target = path ? join(dirname(file), path) : file
  return existsSync(target) && (!anchor || anchorsIn(target).includes(anchor))
}

const files = execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).trim().split('\n')
const broken = files.flatMap((file) =>
  Array.from(withoutCode(file).matchAll(/\]\(([^)\s]+)\)/g), ([, link]) => link)
    .filter((link) => !/^[a-z]+:/.test(link) && !leadsSomewhere(file, link))
    .map((link) => `${file}: ${link}`),
)
for (const link of broken) console.error(`Broken link in ${link}`)
process.exitCode = broken.length > 0 ? 1 : 0
