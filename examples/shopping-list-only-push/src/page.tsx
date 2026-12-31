import { raw } from 'hono/html'
import type { Item } from './list'

export const Page = ({ items }: { items: readonly Item[] }) => (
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
        <form method="post" action="/items" class="join mb-4 w-full">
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
      <button formaction={`/items/${id}/${done ? 'undone' : 'done'}`} class="btn join-item">
        {done ? 'Undo' : 'Done'}
      </button>
      <button formaction={`/items/${id}/remove`} class="btn join-item text-error">
        Remove
      </button>
    </form>
  </li>
)
