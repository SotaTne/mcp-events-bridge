import { describe, expect, it } from 'vitest'
import * as z from 'zod/v4'

import { EventsExtension } from '../src/index'
import { serve } from './harness'

const NAME = 'incident.created'
const P = z.object({ n: z.number() })
const INPUT = z.object({
  region: z.string().meta({ 'x-mcp-header': 'Region' }),
  severity: z.string().optional(),
})
const HOOK = 'https://hooks.example.com/mcp'
const SECRET = `whsec_${btoa('x'.repeat(32))}`

function served(events = new EventsExtension()) {
  events.registerEvent(NAME, {
    inputSchema: INPUT,
    payloadSchema: P,
    check: () => ({ events: [], cursor: 'h1' }),
  })
  return serve(events)
}

function poll(args: Record<string, unknown>) {
  return ['events/poll', { name: NAME, arguments: args, cursor: null }] as const
}

describe('Mcp-Param headers on events requests', () => {
  it('rejects a poll whose Mcp-Param-Region is missing', async () => {
    const { reply } = await served().rpc(...poll({ region: 'us-west1' }))
    expect(reply.error?.code).toBe(-32_020)
    expect(reply.error?.data).toMatchObject({ mismatch: { header: 'Mcp-Param-Region' } })
  })

  it('rejects a poll whose Mcp-Param-Region disagrees with the body', async () => {
    const { reply } = await served().rpc(...poll({ region: 'us-west1' }), {
      headers: { 'Mcp-Param-Region': 'eu-west1' },
    })
    expect(reply.error?.code).toBe(-32_020)
  })

  it('accepts a matching header', async () => {
    const { reply } = await served().rpc(...poll({ region: 'us-west1', severity: 'high' }), {
      headers: { 'Mcp-Param-Region': 'us-west1' },
    })
    expect(reply.result).toMatchObject({ events: [], cursor: 'h1' })
  })

  it('accepts a non-ASCII value in the base64 sentinel', async () => {
    const header = `=?base64?${btoa(String.fromCodePoint(...new TextEncoder().encode('zürich')))}?=`
    const { reply } = await served().rpc(...poll({ region: 'zürich' }), {
      headers: { 'Mcp-Param-Region': header },
    })
    expect(reply.result).toMatchObject({ cursor: 'h1' })
  })

  it.each([
    ['events/subscribe', { delivery: { mode: 'webhook', url: HOOK, secret: SECRET } }],
    ['events/unsubscribe', { delivery: { url: HOOK } }],
    ['events/stream', {}],
  ])('rejects a mismatch on %s too', async (method, extra) => {
    const { reply } = await served().rpc(
      method,
      { name: NAME, arguments: { region: 'us-west1' }, ...extra },
      { headers: { 'Mcp-Param-Region': 'eu-west1' } },
    )
    expect(reply.error?.code).toBe(-32_020)
  })

  it('checks against the inputSchema an update() gives', async () => {
    const events = new EventsExtension()
    const handle = events.registerEvent(NAME, {
      inputSchema: z.object({ region: z.string() }),
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'h1' }),
    })
    const { rpc } = serve(events)
    expect((await rpc(...poll({ region: 'us-west1' }))).reply.result).toBeDefined()
    handle.update({ inputSchema: INPUT })
    expect((await rpc(...poll({ region: 'us-west1' }))).reply.error?.code).toBe(-32_020)
  })

  it('keeps checking a type that was registered again after a stale handle removes it', async () => {
    const events = new EventsExtension()
    const first = events.registerEvent(NAME, {
      inputSchema: INPUT,
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'h1' }),
    })
    events.registerEvent(NAME, {
      inputSchema: INPUT,
      payloadSchema: z.object({ m: z.number() }),
      check: () => ({ events: [], cursor: 'h2' }),
    })
    first.remove()
    const { reply } = await serve(events).rpc(...poll({ region: 'us-west1' }))
    expect(reply.error?.code).toBe(-32_020)
  })

  it('stops checking a removed type', async () => {
    const events = new EventsExtension()
    const handle = events.registerEvent(NAME, {
      inputSchema: INPUT,
      payloadSchema: P,
      check: () => ({ events: [], cursor: 'h1' }),
    })
    handle.remove()
    const { reply } = await serve(events).rpc(...poll({ region: 'us-west1' }))
    expect(reply.error?.code).not.toBe(-32_020)
  })
})
