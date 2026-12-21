import { DurableObject } from 'cloudflare:workers'
import { createEventPipe } from '@mcp-events-bridge/pipe'
import { EventsExtension } from '@modelcontextprotocol/server/ext/events'
import { z } from 'zod/v4'

declare global {
  namespace Cloudflare {
    interface Env {
      FEEDS: DurableObjectNamespace<Feed>
    }
  }
}

const auth = { clientId: 'test', token: 'test', scopes: [] }
const target = { name: 'item.created' }

export class Feed extends DurableObject {
  readonly instance = crypto.randomUUID()
  private readonly events = new EventsExtension()
  private readonly pipe = createEventPipe({ events: this.events, onError: console.error })
  closed = 0
  private readonly source = this.events.registerEvent(target.name, {
    emitOnly: true,
    replay: false,
    onUnsubscribe: () => {
      this.closed++
    },
    payloadSchema: z.object({ seq: z.number().int().min(0).max(255) }),
  })
  private stopStream?: () => Promise<void>

  async fetch() {
    const stream = await this.pipe.push(target, auth)
    const iterator = stream[Symbol.asyncIterator]()
    // One byte per sequence number keeps the fixture independent of HTTP chunk boundaries.
    return new Response(
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          const item = await iterator.next()
          if (item.done) controller.close()
          else controller.enqueue(Uint8Array.of(Number(item.value.data.seq)))
        },
        cancel: () => stream.cancel(),
      }),
    )
  }
  async start() {
    const stream = await this.pipe.push(target, auth)
    const consume = async () => {
      for await (const event of stream) {
        await this.ctx.storage.put('last', event.data.seq)
      }
    }
    const done = consume()
    this.ctx.waitUntil(done)
    this.stopStream = async () => {
      await stream.cancel()
      await done
    }
  }
  async stop() {
    await this.stopStream?.()
    this.stopStream = undefined
  }
  async emit(seq: number) {
    await this.source.emit({ data: { seq } })
    await this.events.settled()
  }
  async state() {
    return { active: !!this.stopStream, last: await this.ctx.storage.get<number>('last') }
  }
}
