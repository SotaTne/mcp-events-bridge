import { expect, vi } from 'vitest'
import type { Agent } from './agent'
import { connectPolyfillAgent } from './polyfill-agent'
import type { Mode } from './server'
import { connectStandardAgent } from './standard-agent'

const agents = { standard: connectStandardAgent, polyfill: connectPolyfillAgent }

/** The standard way and the polyfill, in each of these modes. For `it.each`, before a title. */
export function waysOf(...modes: Mode[]) {
  return modes.flatMap((mode) =>
    Object.entries(agents).map(([who, connect]) => ({ mode, who, connect })),
  )
}

export const everyWay = waysOf('poll', 'push', 'webhook')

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
