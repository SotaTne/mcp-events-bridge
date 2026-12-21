import { env } from 'cloudflare:workers'
import { evictDurableObject, runInDurableObject } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('購読 RPC の終了後も別の RPC で発生したイベントを保存し、解除できる', async () => {
  const feed = env.FEEDS.getByName('live')
  await feed.start()
  await feed.emit(1)
  await expect.poll(async () => (await feed.state()).last).toBe(1)
  await feed.stop()
  await feed.emit(2)
  expect(await feed.state()).toEqual({ active: false, last: 1 })
})

it('DO の退避後は保存済みの値だけが残り、明示的に再購読できる', async () => {
  const feed = env.FEEDS.getByName('restart')
  await feed.start()
  const before = await runInDurableObject(feed, (instance) => instance.instance)
  await feed.emit(10)
  await expect.poll(async () => (await feed.state()).last).toBe(10)
  await feed.stop()
  await evictDurableObject(feed)
  expect(await runInDurableObject(feed, (instance) => instance.instance)).not.toBe(before)
  expect(await feed.state()).toEqual({ active: false, last: 10 })
  await feed.start()
  try {
    await feed.emit(11)
    await expect.poll(async () => (await feed.state()).last).toBe(11)
  } finally {
    await feed.stop()
  }
})

it('レスポンスを閉じる前に push イベントを順次読み出せる', async () => {
  const feed = env.FEEDS.getByName('stream')
  const response = await feed.fetch('https://pipe.invalid/stream')
  const reader = response.body!.getReader()
  try {
    for (const seq of [1, 2]) {
      await feed.emit(seq)
      const chunk = await reader.read()
      expect(chunk.done).toBe(false)
      expect(Array.from(chunk.value!)).toEqual([seq])
    }
  } finally {
    await reader.cancel()
  }
  await expect.poll(() => runInDurableObject(feed, (instance) => instance.closed)).toBe(1)
})

it('購読中に DO が強制終了した場合、保存値は残り、ストリームは再作成が必要になる', async () => {
  const feed = env.FEEDS.getByName('abort')
  await feed.start()
  await feed.emit(20)
  await expect.poll(async () => (await feed.state()).last).toBe(20)
  await expect(runInDurableObject(feed, (_, ctx) => ctx.abort('test reset'))).rejects.toThrow(
    'test reset',
  )
  const restarted = env.FEEDS.getByName('abort')
  expect(await restarted.state()).toEqual({ active: false, last: 20 })
  await restarted.start()
  try {
    await restarted.emit(21)
    await expect.poll(async () => (await restarted.state()).last).toBe(21)
  } finally {
    await restarted.stop()
  }
})
