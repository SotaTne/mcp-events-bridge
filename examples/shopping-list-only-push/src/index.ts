import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { createApp } from './app'
import { createList } from './list'
import { createMuseConnectors } from './muse'

const THREE_HOURS_MS = 3 * 60 * 60 * 1000

const muse = createMuseConnectors('muse.json')
// The tokens of a pairing last about 4 hours.
await muse.refresh()
setInterval(muse.refresh, THREE_HOURS_MS)

const app = createApp({
  members: new Map(Object.entries(JSON.parse(process.env.MEMBERS!))),
  list: createList('list.json'),
  createConnector: muse.createConnector,
  onNotifyFail: (error, message) => muse.sendLater(error, message),
})
const server = new Hono().use('/style.css', serveStatic({ root: 'public' })).route('/', app)

serve({ fetch: server.fetch, hostname: '127.0.0.1', port: 8787 }, ({ port }) =>
  console.log(`Shopping list on http://localhost:${port}`),
)
