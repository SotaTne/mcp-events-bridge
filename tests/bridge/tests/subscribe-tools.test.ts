import { createEventsBridge, createEventsToolDefinitions } from '@mcp-events-polyfill/tools'
import { expect, it, vi } from 'vitest'
import { createPushApp } from '../app/push'

const target = { name: 'todo.created', arguments: { project: '仕事' } }

it('modes で使えるツールだけが並ぶ', () => {
  const fetch = async () => new Response()
  const push = { principalOf: () => 'alice', notify() {} }
  const namesOf = (bridge: Parameters<typeof createEventsToolDefinitions>[0]) =>
    createEventsToolDefinitions(bridge).map(({ name }) => name)
  const webhook = { ...push, webhookMasterSecret: 'a-master-secret-of-32-characters' }
  const subscriptionTools = ['events_subscribe', 'events_unsubscribe', 'events_read_by_id']

  expect(namesOf(createEventsBridge({ modes: ['poll'], fetch }))).toEqual([
    'events_list',
    'events_poll',
  ])
  for (const bridge of [
    createEventsBridge({ modes: ['push'], fetch, ...push }),
    createEventsBridge({ modes: ['webhook'], fetch, ...webhook }),
  ]) {
    expect(namesOf(bridge)).toEqual(['events_list', ...subscriptionTools])
  }
  expect(namesOf(createEventsBridge({ modes: ['poll', 'push'], fetch, ...push }))).toEqual([
    'events_list',
    'events_poll',
    ...subscriptionTools,
  ])
})

it('エージェントがツールだけで購読し、通知された id で読み、解除する', async () => {
  const { connectAgent, emit, notified, open } = createPushApp()
  const agent = await connectAgent('alice')
  const call = async (name: string, args: Record<string, unknown>) =>
    (await agent.callTool({ name, arguments: args })).structuredContent

  expect(await call('events_subscribe', target)).toEqual({
    name: 'todo.created',
    refreshBefore: null,
  })
  await emit('alice', '自分のタスク')
  await vi.waitFor(() => expect(notified).toHaveLength(1))
  expect(await call('events_read_by_id', { id: notified[0]!.id })).toMatchObject({
    name: 'todo.created',
    data: { owner: 'alice', title: '自分のタスク' },
  })

  expect(await call('events_unsubscribe', target)).toEqual({
    name: 'todo.created',
    status: 'unsubscribed',
  })
  await vi.waitFor(() => expect(open.size).toBe(0))
})

it('引数を間違えて解除できなければ、エージェントに理由を伝える', async () => {
  const { connectAgent, open } = createPushApp()
  const agent = await connectAgent('alice')
  await agent.callTool({ name: 'events_subscribe', arguments: target })
  const result = await agent.callTool({
    name: 'events_unsubscribe',
    arguments: { name: 'todo.created', arguments: { project: '家' } },
  })
  expect(result).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: expect.stringContaining('Not subscribed to todo.created') }],
  })
  expect(open.size).toBe(1)
})
