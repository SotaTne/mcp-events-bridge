import { expect, it, vi } from 'vitest'
import type { Agent } from './agent'
import { connectPolyfillAgent } from './polyfill-agent'
import type { Mode } from './server'
import { connectStandardAgent } from './standard-agent'

const agents = { standard: connectStandardAgent, polyfill: connectPolyfillAgent }

/** What a scene is here for: the official requirements it shows to be met, or a reason of its own. */
type Basis = { official: string[] } | { because: string }

declare module 'vitest' {
  interface TaskMeta {
    basis?: Basis & { title: string }
  }
}

interface Way {
  mode: Mode
  who: keyof typeof agents
  connect: (typeof agents)[keyof typeof agents]
}

/** Runs one scene with the standard client and with the polyfill, in each of the modes. */
export function compare(
  title: string,
  { modes, ...basis }: Basis & { modes: Mode[] },
  scene: (way: Way) => Promise<void>,
): void {
  const meta = { basis: { ...basis, title } as Basis & { title: string } }
  for (const mode of modes) {
    for (const who of ['standard', 'polyfill'] as const) {
      const connect = agents[who]
      it.concurrent(`${title}: ${mode} / ${who}`, { meta }, () => scene({ mode, who, connect }))
    }
  }
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Tries until it passes. `expect.poll` does not work in concurrent tests. */
export const eventually = (assertion: () => unknown) =>
  vi.waitFor(assertion, { timeout: 6000, interval: 20 })

/** The titles received so far, once this one is among them. */
export async function titlesUntil(agent: Agent, title: string): Promise<string[]> {
  const titles = async () => (await agent.events()).map((event) => event.title)
  await eventually(async () => expect(await titles()).toContain(title))
  return titles()
}
