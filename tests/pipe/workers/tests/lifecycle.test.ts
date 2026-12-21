import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, it, onTestFinished, vi } from 'vitest'

function openBridge(name: string) {
  const bridge = env.BRIDGES.getByName(name)
  onTestFinished(async () => {
    await bridge.stop()
  })
  return bridge
}

it('start: RPC 終了後も別の RPC で発生したイベントを保存する', async () => {
  const bridge = openBridge('start')
  await bridge.start()
  await bridge.emit(1)
  await expect.poll(async () => (await bridge.state()).last).toBe(1)
})

it('stop: 解除後のイベントを保存しない', async () => {
  const bridge = openBridge('stop')
  await bridge.start()
  await bridge.stop()
  await bridge.emit(2)
  expect(await bridge.state()).toEqual({ active: false, last: undefined })
})

async function restart(name: string, mode: 'evict' | 'abort') {
  const bridge = env.BRIDGES.getByName(name)
  const before = await runInDurableObject(bridge, (instance) => instance.instance)
  await bridge.start()
  await bridge.emit(10)
  await vi.waitUntil(async () => (await bridge.state()).last === 10)
  if (mode === 'evict') {
    await bridge.stop()
    await evictDurableObject(bridge)
  } else {
    await expect(runInDurableObject(bridge, (_, ctx) => ctx.abort('test reset'))).rejects.toThrow(
      'test reset',
    )
  }
  const fresh = openBridge(name)
  const after = await runInDurableObject(fresh, (instance) => instance.instance)
  if (before === after) throw new Error('Expected a fresh Durable Object instance')
  return fresh
}

for (const mode of ['evict', 'abort'] as const) {
  it(`${mode}: 再起動後は保存値だけが残り購読は復元されない`, async () => {
    const bridge = await restart(mode + '-state', mode)
    expect(await bridge.state()).toEqual({ active: false, last: 10 })
  })
  it(`${mode}: 明示的に再購読すると新しいイベントが届く`, async () => {
    const bridge = await restart(mode + '-resume', mode)
    await bridge.start()
    await bridge.emit(11)
    await expect.poll(async () => (await bridge.state()).last).toBe(11)
  })
}

async function sharedBridge(name: string) {
  const bridge = env.BRIDGES.getByName(name)
  onTestFinished(async () => {
    await Promise.all([bridge.stop('a'), bridge.stop('b')])
  })
  await Promise.all([bridge.start('a'), bridge.start('b')])
  return bridge
}

it('共有 DO: 二人の保存値を利用者ごとに分離する', async () => {
  const bridge = await sharedBridge('shared')
  await bridge.emit(1, 'a')
  await bridge.emit(2, 'b')
  await expect
    .poll(async () => Promise.all(['a', 'b'].map(async (user) => (await bridge.state(user)).last)))
    .toEqual([1, 2])
})

it('共有 DO: 一人の解除後ももう一人の購読を維持する', async () => {
  const bridge = await sharedBridge('cancel')
  await bridge.stop('a')
  await bridge.emit(3, 'b')
  await expect.poll(async () => (await bridge.state('b')).last).toBe(3)
})
