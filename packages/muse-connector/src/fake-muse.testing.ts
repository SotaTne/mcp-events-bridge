import { answerHandshake, type Channel } from 'noise-xx-aesgcm'
import { concat, utf8, type Bytes } from './bytes'
import { encodeControlMessage, takeControlMessages } from './messages/control'
import { decodeMessage, encodeMessage, type Field } from './messages/protobuf'

interface Side {
  send(message: Bytes): void
  close(): void
}

/** What a test makes Muse do instead of its usual. */
export interface FakeMuseOptions {
  /** It cannot be connected to until it is asked to wake up. */
  asleep?: boolean
  /** What it answers to being told who connects. */
  registration?: Record<string, unknown>
  chatStatus?: number
  chatAnswer?: string
  /** It gives up on the message. */
  resets?: boolean
  /** It takes the message, and then never says anything. */
  silent?: boolean
  /** It ends the connection instead of answering the message. */
  hangsUp?: boolean
  vms?: unknown
  refreshed?: unknown
  apiStatus?: number
}

interface ControlRequest {
  id: string
  method: string
  params: { node_id: string }
}

/** A Muse as the SDK of Meta describes it. It takes the pairing of the tests and no other. */
export function createFakeMuse(options: FakeMuseOptions = {}) {
  let asleep = options.asleep ?? false
  const muse = {
    /** What it was told, and by which device. */
    told: [] as { message: string; device_id: string }[],
    wakeups: [] as string[],
    connections: 0,
    api,
    refusal,
    connect,
  }

  /** Answers api.muse.ai. */
  async function api(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const authorization = request.headers.get('Authorization')
    if (options.apiStatus) return new Response('no', { status: options.apiStatus })
    if (pathname === '/device_token/refresh') {
      const { device_id, sdk_token } = (await request.json()) as Record<string, string>
      if (authorization !== 'Bearer hatch_refresh:refresh-1')
        return new Response('', { status: 401 })
      if (device_id !== 'node-1' || sdk_token !== 'sdk-1') return new Response('', { status: 400 })
      return Response.json(
        options.refreshed ?? {
          payload: { access_token: 'access-2', refresh_token: 'hatch_refresh:refresh-2' },
        },
      )
    }
    if (authorization !== 'Bearer access-1') return new Response('', { status: 401 })
    if (pathname === '/vm/wake') {
      asleep = false
      muse.wakeups.push(((await request.json()) as { vm_id: string }).vm_id)
      return new Response()
    }
    const other = { vm_id: 'other', vm_url: 'wss://other.example/', vm_auth_token: 'other-token' }
    const own = { vm_id: 'vm 1', vm_url: 'wss://vm.example/', vm_auth_token: 'vm-token' }
    return Response.json({ vm_list: options.vms ?? [other, { ...own, default: true }] })
  }

  /** The status it refuses a connection with, if it does. */
  function refusal(url: string, authorization: string | null): number | undefined {
    const { hostname, pathname, searchParams } = new URL(url)
    if (hostname !== 'hatch.metaaivm.com' || pathname !== '/v1/noise') return 404
    if (searchParams.get('vm_id') !== 'vm 1' || authorization !== 'Bearer vm-token') return 401
    return asleep ? 503 : undefined
  }

  /** Answers one connection. Give what it returns the messages as they come. */
  function connect(side: Side): (message: Bytes) => Promise<void> {
    muse.connections += 1
    let answered: Awaited<ReturnType<typeof answerHandshake>> | undefined
    let channel: Channel | undefined
    let control: Bytes = new Uint8Array()
    let registered = false

    /** In two pieces, as Muse may do with any answer. */
    async function answer(streamId: number, content: Field): Promise<void> {
      const frame = encodeMessage([[1, [[1, streamId], content]]])
      const middle = Math.floor(frame.length / 2)
      for (const [index, piece] of [frame.slice(0, middle), frame.slice(middle)].entries()) {
        const fields: Field[] = [
          [1, 7],
          [2, index],
          [3, 2],
          [4, piece],
        ]
        side.send(await channel!.encrypt(encodeMessage(fields)))
      }
    }

    async function takeControl(streamId: number, part: Bytes): Promise<void> {
      control = concat(control, part)
      const { messages } = takeControlMessages(control)
      for (const { id, method, params } of messages as ControlRequest[]) {
        registered = method === 'link.register' && params.node_id === 'node-1'
        // It may have something else to say first, and says nothing to keep the connection open.
        const said = concat(
          new Uint8Array(4),
          encodeControlMessage({ method: 'link.invoke', id: 'other' }),
          encodeControlMessage({ id, ok: true, ...options.registration }),
        )
        await answer(streamId, [4, [[1, said.slice(0, 9)]]])
        await answer(streamId, [4, [[1, said.slice(9)]]])
      }
    }

    async function takeChat(streamId: number, body: Bytes): Promise<void> {
      if (options.hangsUp) return side.close()
      if (options.resets) return answer(streamId, [5, [[2, 'busy']]])
      if (!registered)
        return answer(streamId, [
          3,
          [
            [1, 409],
            [4, 1],
          ],
        ])
      muse.told.push(JSON.parse(new TextDecoder().decode(body)))
      if (options.silent) return
      // The control stream stays open, so more may come on it at any time.
      const other = encodeControlMessage({ method: 'link.invoke', id: 'another' })
      await answer(1, [4, [[1, other]]])
      await answer(streamId, [3, [[1, options.chatStatus ?? 200]]])
      const acknowledged = utf8(options.chatAnswer ?? '{"message_id":"m1"}')
      await answer(streamId, [
        4,
        [
          [1, acknowledged],
          [2, 1],
        ],
      ])
    }

    async function take(message: Bytes): Promise<void> {
      if (!answered) {
        answered = await answerHandshake(message)
        return side.send(answered.answer)
      }
      if (!channel) {
        ;({ channel } = await answered.finish(message))
        return
      }
      const addressed = decodeMessage(decodeMessage(await channel.decrypt(message)).bytes(4))
      const frame = decodeMessage(addressed.bytes(2))
      const [service, streamId] = [Number(addressed.integer(1)), Number(frame.integer(1))]
      const request = decodeMessage(frame.bytes(2))
      if (frame.has(4)) return takeControl(streamId, decodeMessage(frame.bytes(4)).bytes(1))
      const to = `${service} ${request.text(1)} ${request.text(2)}`
      if (to === '6 POST /api/gadget/control') return answer(streamId, [3, [[1, 200]]])
      if (to === '0 POST /chat/stream') return takeChat(streamId, request.bytes(4))
      await answer(streamId, [
        3,
        [
          [1, 404],
          [4, 1],
        ],
      ])
    }

    let last = Promise.resolve()
    return (message) => (last = last.then(() => take(message)))
  }

  return muse
}
