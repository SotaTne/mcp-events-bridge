import { env } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { expect, it } from 'vitest'

it('レスポンスを閉じる前に push イベントを順次読み出せる', async () => {
  const forwarder = env.STREAM_FORWARDERS.getByName('stream')
  const response = await forwarder.fetch('https://pipe.invalid/stream')
  const reader = response.body!.getReader()
  try {
    for (const seq of [1, 2]) {
      await forwarder.emit(seq)
      const chunk = await reader.read()
      expect(chunk.done).toBe(false)
      expect(Array.from(chunk.value!)).toEqual([seq])
    }
  } finally {
    await reader.cancel()
  }
})

it('cancel: HTTP の読み取りを中断すると購読が閉じる', async () => {
  const forwarder = env.STREAM_FORWARDERS.getByName('disconnect')
  const response = await forwarder.fetch('https://pipe.invalid/stream')
  const reader = response.body!.getReader()
  await forwarder.emit(1)
  await reader.read()
  await reader.cancel()
  await expect.poll(() => runInDurableObject(forwarder, (instance) => instance.closed)).toBe(1)
})
