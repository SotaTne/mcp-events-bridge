import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, it, onTestFinished, vi } from 'vitest'

function openConsumer(name: string) {
  const consumer = env.CONSUMERS.getByName(name)
  onTestFinished(async () => {
    await consumer.stop()
  })
  return consumer
}

it('start: RPC 終了後も別の RPC で発生したイベントを保存する', async () => {
  const consumer = openConsumer('start')
  await consumer.start()
  await consumer.emit(1)
  await expect.poll(async () => (await consumer.subscriptionState()).last).toBe(1)
})

it('stop: 解除後のイベントを保存しない', async () => {
  const consumer = openConsumer('stop')
  await consumer.start()
  await consumer.stop()
  await consumer.emit(2)
  expect(await consumer.subscriptionState()).toEqual({ active: false, last: undefined })
})

async function restart(name: string, mode: 'evict' | 'abort') {
  const consumer = env.CONSUMERS.getByName(name)
  const before = await runInDurableObject(consumer, (instance) => instance.instance)
  await consumer.start()
  await consumer.emit(10)
  await vi.waitUntil(async () => (await consumer.subscriptionState()).last === 10)
  if (mode === 'evict') {
    await consumer.stop()
    await evictDurableObject(consumer)
  } else {
    await expect(runInDurableObject(consumer, (_, ctx) => ctx.abort('test reset'))).rejects.toThrow(
      'test reset',
    )
  }
  const fresh = openConsumer(name)
  const after = await runInDurableObject(fresh, (instance) => instance.instance)
  if (before === after) throw new Error('Expected a fresh Durable Object instance')
  return fresh
}

for (const mode of ['evict', 'abort'] as const) {
  it(`${mode}: 再起動後は保存値だけが残り購読は復元されない`, async () => {
    const consumer = await restart(mode + '-state', mode)
    expect(await consumer.subscriptionState()).toEqual({ active: false, last: 10 })
  })
  it(`${mode}: 明示的に再購読すると新しいイベントが届く`, async () => {
    const consumer = await restart(mode + '-resume', mode)
    await consumer.start()
    await consumer.emit(11)
    await expect.poll(async () => (await consumer.subscriptionState()).last).toBe(11)
  })
}

async function sharedConsumer(name: string) {
  const consumer = env.CONSUMERS.getByName(name)
  onTestFinished(async () => {
    await Promise.all([consumer.stop('a'), consumer.stop('b')])
  })
  await Promise.all([consumer.start('a'), consumer.start('b')])
  return consumer
}

it('共有 DO: 二人の保存値を利用者ごとに分離する', async () => {
  const consumer = await sharedConsumer('shared')
  await consumer.emit(1, 'a')
  await consumer.emit(2, 'b')
  await expect
    .poll(async () =>
      Promise.all(['a', 'b'].map(async (user) => (await consumer.subscriptionState(user)).last)),
    )
    .toEqual([1, 2])
})

it('共有 DO: 一人の解除後ももう一人の購読を維持する', async () => {
  const consumer = await sharedConsumer('cancel')
  await consumer.stop('a')
  await consumer.emit(3, 'b')
  await expect.poll(async () => (await consumer.subscriptionState('b')).last).toBe(3)
})
