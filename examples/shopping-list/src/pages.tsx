import type { SubscriptionsStatus } from '@mcp-events-polyfill/tools'
import { css, Style } from 'hono/css'
import { html, raw } from 'hono/html'
import type { FC, PropsWithChildren } from 'hono/jsx'
import type { Item } from './shopping-server'

const pageStyle = css`
  max-width: 30rem;
  margin: 2rem auto;
  padding: 0 1rem;
  font: 1.05rem/1.5 system-ui;

  nav,
  li,
  .add {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  nav form,
  li form {
    margin-left: auto;
  }
  ul {
    padding: 0;
  }
  li {
    padding: 0.5rem 0;
    border-bottom: 1px solid #ddd;
    overflow-wrap: anywhere;
  }
  small {
    color: #666;
  }
  input,
  button {
    padding: 0.45rem 0.7rem;
    font: inherit;
  }
  label input {
    display: block;
    box-sizing: border-box;
    width: 100%;
    margin-bottom: 0.6rem;
  }
  .add input {
    flex: 1;
    min-width: 0;
  }
  [role='alert'] {
    color: #b00020;
  }
`

const Page: FC<PropsWithChildren<{ member?: string }>> = ({ member, children }) => (
  <>
    {raw('<!DOCTYPE html>')}
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Shopping list</title>
        <Style />
      </head>
      <body class={pageStyle}>
        {member && (
          <nav>
            <a href="/">List</a>
            <a href="/settings">Settings</a>
            <form method="post" action="/logout">
              <button>Sign out {member}</button>
            </form>
          </nav>
        )}
        <h1>Shopping list</h1>
        {children}
      </body>
    </html>
  </>
)

const Problem: FC<{ text?: string | undefined }> = ({ text }) => text && <p role="alert">{text}</p>

export const LoginPage: FC<{ problem?: string }> = ({ problem }) => (
  <Page>
    <Problem text={problem} />
    <form method="post" action="/login">
      <label>
        Your token
        <input name="token" type="password" autocomplete="current-password" required autofocus />
      </label>
      <button>Sign in</button>
    </form>
  </Page>
)

interface ListPageProps {
  member: string
  items: Item[]
  /** Left out when they go to a Muse. */
  messages?: string[] | undefined
}

export const ListPage: FC<ListPageProps> = ({ member, items, messages }) => (
  <Page member={member}>
    <form method="post" action="/items" class="add">
      <input name="name" aria-label="What to buy" placeholder="Milk" required autofocus />
      <button>Add</button>
    </form>
    <div id="live">
      <ul>
        {items.map(({ name, addedBy }) => (
          <li>
            {name} <small>{addedBy}</small>
            <form method="post" action="/items/remove">
              <input type="hidden" name="name" value={name} />
              <button aria-label={`Bought ${name}`}>Bought</button>
            </form>
          </li>
        ))}
      </ul>
      {items.length === 0 && <p>Nothing to buy.</p>}
      {messages && messages.length > 0 && (
        <section>
          <h2>Messages for your agent</h2>
          <p>
            Paste them to your agent, or <a href="/settings">connect your Muse</a> to have them
            sent.
          </p>
          <ul>
            {messages.map((text) => (
              <li>
                <small>{text}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
    {showChanges}
  </Page>
)

/** Shows what the others change, without disturbing what is being typed. */
const showChanges = html`<script type="module">
  setInterval(async () => {
    const page = new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html')
    const live = page.getElementById('live')
    if (live) document.getElementById('live').replaceWith(live)
  }, 3000)
</script>`

interface SettingsPageProps {
  member: string
  /** Of this server, such as `https://example.com`. */
  origin: string
  subscriptions: SubscriptionsStatus['subscriptions']
  hasMuse: boolean
  problem?: string | undefined
}

export const SettingsPage: FC<SettingsPageProps> = (props) => (
  <Page member={props.member}>
    <h2>Your agent</h2>
    <p>Connect it with your token, and ask it to tell you when something is added.</p>
    <dl>
      <dt>If it supports MCP Events, such as dots</dt>
      <dd>
        <code>{props.origin}/mcp</code>
      </dd>
      <dt>If it does not, such as Muse</dt>
      <dd>
        <code>{props.origin}/mcp/polyfill</code>
      </dd>
    </dl>

    <h2>What it is told of by the polyfill</h2>
    <ul>
      {props.subscriptions.map(({ name, arguments: args, refreshBefore }) => (
        <li>
          {name} {refreshBefore && <small>until {refreshBefore.slice(0, 10)}</small>}
          <form method="post" action="/subscriptions/stop">
            <input type="hidden" name="target" value={JSON.stringify({ name, arguments: args })} />
            <button>Stop</button>
          </form>
        </li>
      ))}
    </ul>
    {props.subscriptions.length === 0 && <p>Nothing yet.</p>}

    <h2>Your Muse</h2>
    <Problem text={props.problem} />
    {props.hasMuse ? (
      <form method="post" action="/muse/disconnect">
        <p>Messages go to your Muse.</p>
        <button>Disconnect</button>
      </form>
    ) : (
      <form method="post" action="/muse">
        <p>Messages show on the list page. Enter a pairing to send them to your Muse.</p>
        <Secret name="nodeId" />
        <Secret name="accessToken" />
        <Secret name="refreshToken" />
        <Secret name="sdkToken" />
        <button>Connect</button>
      </form>
    )}
  </Page>
)

const Secret: FC<{ name: string }> = ({ name }) => (
  <label>
    {name}
    <input name={name} type="password" autocomplete="off" required />
  </label>
)
