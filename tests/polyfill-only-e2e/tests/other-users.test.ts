import { generateWebhookSecret } from '@modelcontextprotocol/client/ext/events'
import { expect, it } from 'vitest'
import { authOf, startServer } from '../app/server'

const target = { name: 'todo.created', arguments: { project: '仕事' } }
const [alice, mallory] = [authOf('alice'), authOf('mallory')]

it('他人の購読は解除できず、他人のイベントは、id を知っていても読めない', async () => {
  const { bridge, create, notified } = startServer()
  await bridge.subscribe(target, alice)
  await expect(bridge.unsubscribe(target, mallory)).rejects.toThrow('Not subscribed')
  await create('牛乳')
  const { id } = notified[0]!
  expect(await bridge.read(id, alice)).toMatchObject({ data: { title: '牛乳' } })
  expect(await bridge.read(id, mallory)).toBeNull()
})

it('他人の届け先を知っていても、購読は見えず、解除もできない', async () => {
  const { bridge } = startServer()
  await bridge.subscribe(target, alice, { thread: 'a' })
  expect(await bridge.status(mallory, { thread: 'a' })).toMatchObject({ subscriptions: [] })
  const { subscriptions } = await bridge.status(alice)
  await expect(bridge.unsubscribe(subscriptions[0]!, mallory)).rejects.toThrow('Not subscribed')
  expect(await bridge.status(alice)).toMatchObject({ subscriptions: [{ destination: 'a' }] })
})

// 宛先の URL は、利用者と種類と条件がわかれば組み立てられる。知られても困らないこと。
it('他人の宛先の URL を知って、サーバーに直接頼んでも、購読も解除もできない', async () => {
  const { bridge, create, notified, sent, askDirectlyAs } = startServer()
  await bridge.subscribe(target, alice)
  const { url } = sent[0]!
  const secret = generateWebhookSecret()
  const server = askDirectlyAs('mallory')
  await expect(server.subscribeWebhook(target, { url, secret })).rejects.toThrow('challenge_failed')
  await expect(server.unsubscribeWebhook(target, url)).rejects.toThrow('not found')
  await create('牛乳')
  expect(notified).toMatchObject([{ principal: 'alice' }])
})

it('自分に届いた署名付きの webhook を、他人の宛先に送り直しても断られる', async () => {
  const { bridge, create, notified, sent, send } = startServer()
  await bridge.subscribe(target, alice)
  const { url } = sent[0]!
  await bridge.unsubscribe(target, alice)
  await bridge.subscribe(target, mallory)
  await create('牛乳')
  expect(await send!({ ...sent.at(-1)!, url })).toMatchObject({ status: 401 })
  expect(notified).toMatchObject([{ principal: 'mallory' }])
})
