import { DurableObject } from 'cloudflare:workers'
import { createItemServer } from './mcp'

export class StreamForwarder extends DurableObject {
  closed = 0
  private readonly itemServer = createItemServer(() => {
    this.closed++
  })
  async emit(seq: number) {
    await this.itemServer.emit(seq, 'test')
  }
  async fetch() {
    const pipe = this.itemServer.createPipe('test')
    const stream = await pipe.subscribePush(this.itemServer.target)
    const iterator = stream[Symbol.asyncIterator]()
    // One byte per sequence number keeps the test independent of HTTP chunk boundaries.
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
}
