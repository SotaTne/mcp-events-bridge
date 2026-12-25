import { DurableObject } from 'cloudflare:workers'
import { createFixture } from './mcp'

export class Stream extends DurableObject {
  closed = 0
  private readonly fixture = createFixture(() => {
    this.closed++
  })
  async emit(seq: number) {
    await this.fixture.emit(seq, 'test')
  }
  async fetch() {
    const pipe = this.fixture.createPipe('test')
    const stream = await pipe.subscribePush(this.fixture.target)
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
}
