import { DurableObject } from 'cloudflare:workers'
import { createItemServer } from './mcp'
import { StreamForwarder } from './stream-forwarder'
export { StreamForwarder }

declare global {
  namespace Cloudflare {
    interface Env {
      CONSUMERS: DurableObjectNamespace<Consumer>
      STREAM_FORWARDERS: DurableObjectNamespace<StreamForwarder>
    }
  }
}

export class Consumer extends DurableObject {
  readonly instance = crypto.randomUUID()
  private readonly itemServer = createItemServer()
  private readonly stops = new Map<string, () => Promise<void>>()

  async start(user = 'test') {
    await this.ctx.blockConcurrencyWhile(async () => {
      if (this.stops.has(user)) return
      const pipe = this.itemServer.createPipe(user)
      const stream = await pipe.subscribePush(this.itemServer.target)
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
    await this.itemServer.emit(seq, user)
  }

  async subscriptionState(user = 'test') {
    return { active: this.stops.has(user), last: await this.ctx.storage.get<number>(user) }
  }
}
