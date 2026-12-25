import { DurableObject } from 'cloudflare:workers'
import { createFixture } from './mcp'
import { Stream } from './stream'
export { Stream }

declare global {
  namespace Cloudflare {
    interface Env {
      CONSUMERS: DurableObjectNamespace<Consumer>
      STREAMS: DurableObjectNamespace<Stream>
    }
  }
}

export class Consumer extends DurableObject {
  readonly instance = crypto.randomUUID()
  private readonly fixture = createFixture()
  private readonly stops = new Map<string, () => Promise<void>>()

  async start(user = 'test') {
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.stops.has(user)) return
      const pipe = this.fixture.createPipe(user)
      const stream = await pipe.subscribePush(this.fixture.target)
      const consume = async () => {
        for await (const event of stream) {
          await this.ctx.storage.put(user, event.data.seq)
        }
      }
      const done = consume().finally(() => this.stops.delete(user))
      this.ctx.waitUntil(done)
      this.stops.set(user, async () => {
        await stream.cancel()
        await done
      })
    })
  }

  async stop(user = 'test') {
    await this.stops.get(user)?.()
  }

  async emit(seq: number, user = 'test') {
    await this.fixture.emit(seq, user)
  }

  async state(user = 'test') {
    return { active: this.stops.has(user), last: await this.ctx.storage.get<number>(user) }
  }
}
