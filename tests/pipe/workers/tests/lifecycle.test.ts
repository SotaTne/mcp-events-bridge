import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('購読 RPC の終了後も別の RPC で発生したイベントを保存し、解除できる', async () => {
  const bridge = env.BRIDGES.getByName('live')
  await bridge.start()
  await bridge.emit(1)
  await expect.poll(async () => (await bridge.state()).last).toBe(1)
  await bridge.stop()
  await bridge.emit(2)
  expect(await bridge.state()).toEqual({ active: false, last: 1 })
})

it('DO の退避後は保存済みの値だけが残り、明示的に再購読できる', async () => {
  const bridge = env.BRIDGES.getByName('restart')
  await bridge.start()
  const before = await runInDurableObject(bridge, (instance) => instance.instance)
  await bridge.emit(10)
  await expect.poll(async () => (await bridge.state()).last).toBe(10)
  await bridge.stop()
  await evictDurableObject(bridge)
  expect(await runInDurableObject(bridge, (instance) => instance.instance)).not.toBe(before)
  expect(await bridge.state()).toEqual({ active: false, last: 10 })
  await bridge.start()
  try {
    await bridge.emit(11)
    await expect.poll(async () => (await bridge.state()).last).toBe(11)
  } finally {
    await bridge.stop()
  }
})

it('購読中に DO が強制終了した場合、保存値は残り、ストリームは再作成が必要になる', async () => {
  const bridge = env.BRIDGES.getByName('abort')
  await bridge.start()
  await bridge.emit(20)
  await expect.poll(async () => (await bridge.state()).last).toBe(20)
  await expect(runInDurableObject(bridge, (_, ctx) => ctx.abort('test reset'))).rejects.toThrow(
    'test reset',
  )
  const restarted = env.BRIDGES.getByName('abort')
  expect(await restarted.state()).toEqual({ active: false, last: 20 })
  await restarted.start()
  try {
    await restarted.emit(21)
    await expect.poll(async () => (await restarted.state()).last).toBe(21)
  } finally {
    await restarted.stop()
  }
})

it('同じ DO で購読を分離し、一人の解除後も別の利用者に配信する', async () => {
  const bridge = env.BRIDGES.getByName('shared')
  try {
    await Promise.all([bridge.start('a'), bridge.start('b')])
    await bridge.emit(1, 'a')
    await expect.poll(async () => (await bridge.state('a')).last).toBe(1)
    expect((await bridge.state('b')).last).toBeUndefined()
    await bridge.emit(2, 'b')
    await expect.poll(async () => (await bridge.state('b')).last).toBe(2)
    await bridge.stop('a')
    await bridge.emit(3, 'b')
    await expect.poll(async () => (await bridge.state('b')).last).toBe(3)
    expect(await bridge.state('a')).toEqual({ active: false, last: 1 })
  } finally {
    await Promise.all([bridge.stop('a'), bridge.stop('b')])
  }
})
