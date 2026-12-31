import { env } from 'cloudflare:workers'
import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { basicAuth } from 'hono/basic-auth'
import { csrf } from 'hono/csrf'
import { z } from 'zod/v4'
import { household, type Household } from './household'
import { addItem, answerMcp } from './mcp'
import { Page } from './page'

export { Household } from './household'

declare global {
  namespace Cloudflare {
    interface Env {
      HOUSEHOLD: DurableObjectNamespace<Household>
      /** Each member's name by their token, as JSON. */
      MEMBERS: string
      WEBHOOK_MASTER_SECRET: string
      /** The Muse pairing of each member who has one, by name, as JSON. */
      MUSE_PAIRINGS: string
    }
  }
}

const members = new Map<string, string>(Object.entries(JSON.parse(env.MEMBERS)))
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
app.get('/', async (c) => c.html(<Page items={(await household().list()).items} />))
app.post('/items', zValidator('form', z.object({ name: z.string().min(1) })), async (c) => {
  await addItem(c.req.valid('form').name, c.var.member)
  return c.redirect('/', 303)
})
app.post('/items/:id/:action{done|undone|remove}', async (c) => {
  const { id, action } = c.req.param()
  if (action === 'remove') await household().remove(Number(id))
  else await household().setDone(Number(id), action === 'done')
  return c.redirect('/', 303)
})

export default {
  fetch: app.fetch,
  scheduled: () => household().refreshPairings(),
} satisfies ExportedHandler
