// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript,
// and reduced to what sending a message needs.

import { startHandshake, type Channel } from 'noise-xx-aesgcm'
import { concat, utf8, type Bytes } from './bytes'
import { createAnswerReader } from './messages/answers'
import { encodeControlMessage, takeControlMessages } from './messages/control'
import { encodeBodyPart, encodeRequest, type RequestTarget } from './messages/requests'
import type { Socket } from './socket'

/** An encrypted connection to a Muse. Do one thing at a time with it. */
export interface MuseLink {
  /** Says which of the paired devices this is. Muse wants to know before anything else. */
  register(nodeId: string): Promise<void>
  /** Resolves once Muse has taken the message, not when it has acted on it. */
  sendChat(message: string, nodeId: string): Promise<void>
}

const CONTROL: RequestTarget = { service: 'gadget', streamId: 1 }
const CHAT: RequestTarget = { service: 'daemon', streamId: 2 }

/** The token that opened the socket tells Muse who this is, and TLS that this is Muse. */
export async function startLink(socket: Socket): Promise<MuseLink> {
  const handshake = await startHandshake()
  socket.send(handshake.opening)
  const { closing, channel } = await handshake.finish(await socket.receive())
  socket.send(closing)
  return linkOver(socket, channel)
}

function linkOver(socket: Socket, channel: Channel): MuseLink {
  const readAnswer = createAnswerReader()

  async function send(request: Bytes): Promise<void> {
    socket.send(await channel.encrypt(request))
  }

  /** The body of the answer to a request, as it comes. */
  async function* answerTo({ streamId }: RequestTarget): AsyncGenerator<Bytes, void> {
    for (;;) {
      const part = readAnswer(await channel.decrypt(await socket.receive()))
      if (part?.streamId !== streamId) continue
      if (part.kind === 'reset') throw new Error(`Muse gave up on the request: ${part.reason}`)
      if (part.kind === 'start' && (part.status < 200 || part.status > 299)) {
        throw new Error(`Muse refused the request: HTTP ${part.status}`)
      }
      yield part.body
      if (part.isLast) return
    }
  }

  return {
    async register(nodeId) {
      const id = crypto.randomUUID()
      await send(encodeRequest({ ...CONTROL, method: 'POST', path: '/api/gadget/control' }))
      await send(
        encodeBodyPart(
          CONTROL,
          encodeControlMessage({
            type: 'req',
            id,
            method: 'link.register',
            params: aboutDevice(nodeId),
          }),
        ),
      )
      let received: Bytes = new Uint8Array()
      for await (const part of answerTo(CONTROL)) {
        const { messages, rest } = takeControlMessages(concat(received, part))
        received = rest
        const answer = (messages as RegisterAnswer[]).find((message) => message.id === id)
        if (answer?.error || answer?.ok === false) throw new Error('Muse refused this device')
        if (answer) return
      }
      throw new Error('Muse did not answer who this device is')
    },
    async sendChat(message, nodeId) {
      const headers = {
        'Content-Type': 'application/json',
        'x-request-id': crypto.randomUUID(),
        'x-app-id': 'musegadget',
      }
      const body = utf8(JSON.stringify({ message, output_modality: 'text', device_id: nodeId }))
      await send(encodeRequest({ ...CHAT, method: 'POST', path: '/chat/stream', headers, body }))
      let answer: Bytes = new Uint8Array()
      for await (const part of answerTo(CHAT)) answer = concat(answer, part)
      if (!isJsonObject(new TextDecoder().decode(answer))) {
        throw new Error('Muse did not acknowledge the message')
      }
    },
  }
}

interface RegisterAnswer {
  id?: string
  ok?: boolean
  error?: unknown
}

/** What the SDK says of a device on Linux that takes no commands. */
function aboutDevice(nodeId: string): object {
  return {
    node_id: nodeId,
    display_name: 'MCP Events',
    platform: 'linux',
    version: '1.0.0',
    device_family: 'gadget',
    model_id: 'mcp-events',
    metadata: { model_name: 'MCP Events' },
    is_wakeup_supported: false,
    commands_v2: {},
  }
}

function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null
  } catch {
    return false
  }
}
