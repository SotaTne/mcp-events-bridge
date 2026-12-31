import { zValidator } from '@hono/zod-validator'
import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { csrf } from 'hono/csrf'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod/v4'
import type { Household } from './household'
import { ListPage, LoginPage, SettingsPage } from './pages'

export { Household } from './household'

interface Env {
  HOUSEHOLD: DurableObjectNamespace<Household>
  /** Each member's name by their token, as JSON. */
  MEMBERS: string
  WEBHOOK_MASTER_SECRET: string
}

interface HonoEnv {
  Bindings: Env
  Variables: { member: string }
}

const householdOf = ({ HOUSEHOLD }: Env) => HOUSEHOLD.get(HOUSEHOLD.idFromName('only'))

function memberWith(token: string | undefined, { MEMBERS }: Env): string | undefined {
  return new Map<string, string>(Object.entries(JSON.parse(MEMBERS))).get(token ?? '')
}

const app = new Hono<HonoEnv>()

app.use(
  '/mcp/*',
  createMiddleware<HonoEnv>(async (c, next) => {
    // Never the cookie here, as other sites could make a browser send it.
    const member = memberWith(c.req.header('Authorization')?.replace(/^Bearer /, ''), c.env)
    if (!member) return c.text('Unknown token', 401)
    c.set('member', member)
    await next()
  }),
)
app.all('/mcp', async (c) => {
  const answer: Response = await householdOf(c.env).answerMcp(c.req.raw, c.var.member)
  return answer
})
app.all('/mcp/polyfill', async (c) => {
  const household = householdOf(c.env)
  const answer: Response = await household.answerMcpWithPolyfill(c.req.raw, c.var.member)
  return answer
})

app.use(csrf())

app.get('/login', (c) => c.html(<LoginPage />))
app.post('/login', zValidator('form', z.object({ token: z.string() })), (c) => {
  const { token } = c.req.valid('form')
  if (!memberWith(token, c.env)) return c.html(<LoginPage problem="Unknown token" />, 401)
  setCookie(c, 'token', token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    maxAge: 30 * 24 * 60 * 60,
  })
  return c.redirect('/', 303)
})
app.post('/logout', (c) => {
  deleteCookie(c, 'token')
  return c.redirect('/login', 303)
})

app.use(
  createMiddleware<HonoEnv>(async (c, next) => {
    const member = memberWith(getCookie(c, 'token'), c.env)
    if (!member) return c.redirect('/login', 303)
    c.set('member', member)
    await next()
  }),
)

app.get('/', async (c) => {
  const household = householdOf(c.env)
  const { member } = c.var
  const [items, messages, hasMuse] = await Promise.all([
    household.showItems(),
    household.messagesFor(member),
    household.hasMuse(member),
  ])
  return c.html(
    <ListPage member={member} items={items} messages={hasMuse ? undefined : messages} />,
  )
})

const itemForm = zValidator('form', z.object({ name: z.string().trim().min(1).max(100) }))
app.post('/items', itemForm, async (c) => {
  await householdOf(c.env).addItem(c.req.valid('form').name, c.var.member)
  return c.redirect('/', 303)
})
app.post('/items/remove', itemForm, async (c) => {
  await householdOf(c.env).removeItem(c.req.valid('form').name)
  return c.redirect('/', 303)
})

async function showSettings(c: Context<HonoEnv>, problem?: string) {
  const household = householdOf(c.env)
  const { member } = c.var
  const [subscriptions, hasMuse] = await Promise.all([
    household.subscriptionsOf(member),
    household.hasMuse(member),
  ])
  return c.html(
    <SettingsPage
      member={member}
      origin={new URL(c.req.url).origin}
      subscriptions={subscriptions}
      hasMuse={hasMuse}
      problem={problem}
    />,
    problem ? 400 : 200,
  )
}
app.get('/settings', (c) => showSettings(c))

const target = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()) })
app.post('/subscriptions/stop', zValidator('form', z.object({ target: z.string() })), async (c) => {
  const chosen = target.parse(JSON.parse(c.req.valid('form').target))
  await householdOf(c.env).unsubscribe(chosen, c.var.member)
  return c.redirect('/settings', 303)
})

const secret = z.string().trim().min(1)
const pairingForm = z.object({
  nodeId: secret,
  accessToken: secret,
  refreshToken: secret,
  sdkToken: secret,
})
app.post('/muse', zValidator('form', pairingForm), async (c) => {
  const problem = await householdOf(c.env).connectMuse(c.req.valid('form'), c.var.member)
  return problem ? showSettings(c, problem) : c.redirect('/settings', 303)
})
app.post('/muse/disconnect', async (c) => {
  await householdOf(c.env).disconnectMuse(c.var.member)
  return c.redirect('/settings', 303)
})

export default {
  fetch: app.fetch,
  /** Keeps the Muse pairings working. */
  scheduled: (_, env) => householdOf(env).refreshPairings(),
} satisfies ExportedHandler<Env>
