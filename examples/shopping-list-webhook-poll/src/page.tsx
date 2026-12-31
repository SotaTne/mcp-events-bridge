import { raw } from 'hono/html'
import type { Item } from './household'

export const Page = ({ items }: { items: Item[] }) => (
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
        <form method="post" action="/items" class="mb-4 flex gap-2">
          <input name="name" placeholder="What to buy" required class="w-full rounded border p-2" />
          <button class="rounded bg-blue-600 px-4 py-2 text-white">Add</button>
        </form>
        <ul class="divide-y">{items.map(Row)}</ul>
      </body>
    </html>
  </>
)

const Row = ({ id, name, addedBy, done }: Item) => (
  <li class="flex items-center gap-4 py-3">
    <span class={`flex-1 ${done ? 'text-gray-500 line-through' : ''}`}>
      {name} <small class="inline-block text-gray-500">{addedBy}</small>
    </span>
    <form method="post">
      <button formaction={`/items/${id}/${done ? 'undone' : 'done'}`} class="p-2 text-blue-600">
        {done ? 'Undo' : 'Done'}
      </button>
      <button formaction={`/items/${id}/remove`} class="p-2 text-red-600">
        Remove
      </button>
    </form>
  </li>
)
