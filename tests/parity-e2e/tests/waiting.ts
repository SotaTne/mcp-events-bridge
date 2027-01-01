import { expect, vi } from 'vitest'
import type { Agent } from '../app/agent'

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Tries until it passes. `expect.poll` does not work in concurrent tests.
 *
 * Long enough for a slow machine, as push asks for an event it could not store after 5 seconds. Not
 * long enough for it to ask twice, which takes 30 more.
 */
export const eventually = (assertion: () => unknown) =>
  vi.waitFor(assertion, { timeout: 10_000, interval: 20 })

/** The titles received so far, once this one is among them. */
export async function titlesUntil(agent: Agent, title: string): Promise<string[]> {
  const titles = async () => (await agent.events()).map(({ data }) => data.title as string)
  await eventually(async () => expect(await titles()).toContain(title))
  return titles()
}
