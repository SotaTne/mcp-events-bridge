import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { basicAuth } from 'hono/basic-auth'
import { csrf } from 'hono/csrf'
import { z } from 'zod/v4'
import { createShoppingMcp } from './mcp'
import { Page } from './page'

type Options = Parameters<typeof createShoppingMcp>[0] & {
  /** Names by token. */
  members: Map<string, string>
}

export function createApp({ members, ...options }: Options) {
  const { list } = options
  const { addItem, answerMcp } = createShoppingMcp(options)
  const app = new Hono<{ Variables: { member: string } }>()

  app.all('/mcp', async (c) => {
    const token = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? ''
    const member = members.get(token)
    if (!member) return c.text('Unknown token', 401)
    return answerMcp(c.req.raw, { token, clientId: member, scopes: [] })
  })

  // The browser asks for the name and the token.
  app.use(
    csrf(),
    basicAuth({
      verifyUser: (name, token) => members.get(token) === name,
      onAuthSuccess: (c, name) => c.set('member', name),
    }),
  )
  app.get('/', (c) => c.html(<Page items={list.items()} />))
  app.post('/items', zValidator('form', z.object({ name: z.string().min(1) })), async (c) => {
    await addItem(c.req.valid('form').name, c.var.member)
    return c.redirect('/', 303)
  })
  app.post('/items/:id/:action{done|undone|remove}', (c) => {
    const { id, action } = c.req.param()
    if (action === 'remove') list.remove(Number(id))
    else list.setDone(Number(id), action === 'done')
    return c.redirect('/', 303)
  })
  return app
}
