import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { basicAuth } from 'hono/basic-auth'
import { csrf } from 'hono/csrf'
import { raw } from 'hono/html'
import type { Db } from 'lowdb'
import { z } from 'zod/v4'

export interface Item {
  id: number
  name: string
  addedBy: string
  done: boolean
}

interface Options {
  members: Map<string, string>
  list: Db<{ lastId: number; items: Item[] }>
  addItem: (name: string, addedBy: string) => Promise<void>
}

/** The page for people. It has nothing to do with events. */
export function createPage({ members, list, addItem }: Options) {
  const page = new Hono<{ Variables: { member: string } }>()
  // The browser asks for the name and the token.
  page.use(
    csrf(),
    basicAuth({
      verifyUser: (name, token) => members.get(token) === name,
      onAuthSuccess: (c, name) => c.set('member', name),
    }),
  )
  page.get('/', (c) => c.html(<Page items={list.data.items} />))
  page.post('/add', zValidator('form', z.object({ name: z.string().min(1) })), async (c) => {
    await addItem(c.req.valid('form').name, c.var.member)
    return c.redirect('/', 303)
  })
  page.post('/toggle/:id', (c) => {
    list.update(({ items }) => {
      const item = items.find(({ id }) => id === Number(c.req.param('id')))
      if (item) item.done = !item.done
    })
    return c.redirect('/', 303)
  })
  page.post('/remove/:id', (c) => {
    list.update((draft) => {
      draft.items = draft.items.filter(({ id }) => id !== Number(c.req.param('id')))
    })
    return c.redirect('/', 303)
  })
  return page
}

const Page = ({ items }: { items: readonly Item[] }) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Shopping list</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body class="mx-auto max-w-md p-4">
        <h1 class="mb-4 text-2xl font-bold">Shopping list</h1>
        <form method="post" action="/add" class="join mb-4 w-full">
          <input name="name" placeholder="What to buy" required class="input join-item w-full" />
          <button class="btn btn-primary join-item">Add</button>
        </form>
        <ul class="list">{items.map(Row)}</ul>
      </body>
    </html>
  </>
)

const Row = ({ id, name, addedBy, done }: Item) => (
  <li class="list-row items-center px-0">
    <span class={`list-col-grow ${done ? 'line-through opacity-60' : ''}`}>
      {name} <small class="opacity-60">{addedBy}</small>
    </span>
    <form method="post" class="join">
      <button formaction={`/toggle/${id}`} class="btn join-item">
        {done ? 'Undo' : 'Done'}
      </button>
      <button formaction={`/remove/${id}`} class="btn join-item text-error">
        Remove
      </button>
    </form>
  </li>
)
