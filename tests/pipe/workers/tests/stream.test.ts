import { env } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('レスポンスを閉じる前に push イベントを順次読み出せる', async () => {
  const feed = env.STREAMS.getByName('stream')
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
