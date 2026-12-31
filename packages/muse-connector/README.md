# @mcp-events-polyfill/muse-connector

Sends event notifications to your [Muse](https://muse.ai), from serverless hosts too.

> **Built with reference to [MuseKnock](https://github.com/Code-Hex/MuseKnock) by Code-Hex**, which showed that a Worker can connect to Muse for one message and close the connection again. No code is taken from it.
> The protocol is ported from Meta's [Muse Gadget SDK](https://github.com/facebookincubator/muse-gadget-sdk) (Apache 2.0).
> Not affiliated with or endorsed by either.

**Not tried with a real Muse yet**, only with a fake one written from Meta's SDK. Not published yet either.

## Use

It is a [connector](../tools/README.md#connectors) for the Events bridge. Your application decides where the pairing comes from.

```ts
import { createMuseConnector } from '@mcp-events-polyfill/muse-connector'
import { createEventsBridge } from '@mcp-events-polyfill/tools'

const bridge = createEventsBridge({
  // ...
  async createConnector({ principal }) {
    const pairing = await pairings.get(principal)
    if (!pairing) throw new Error('The owner of this server has to pair your Muse with it first')
    return createMuseConnector(pairing)
  },
})
```

Two examples use it: [on Cloudflare Workers](../../examples/shopping-list-only-webhook/README.md), and [on a Node.js server](../../examples/shopping-list-only-push/README.md).

Each message gets a connection of its own, and arrives in the main chat of the Muse. Muse also needs your MCP server as a connector of its own, to read the events it is told of.

## Pair with Muse

This package does not pair. It takes a `MusePairing`, however you got it, and never uses Bluetooth itself:

| `MusePairing` | What it is |
| --- | --- |
| `nodeId` | The ID of the device that was paired |
| `accessToken` | Opens connections, for about 4 hours |
| `refreshToken` | Gets the next two tokens |
| `sdkToken` | Your [SDK token](https://gadgets.muse.ai/settings/sdk-tokens), the one it was paired with |

Pairing is done once. There are two known ways:

- **With Bluetooth**, as Meta's [Linux SDK](https://github.com/facebookincubator/muse-gadget-sdk/tree/main/linux) does: you approve the device in the Muse app. The SDK saves `node_id`, `access_token` and `refresh_token` in `/var/lib/musegadget/pairing.json`. Stop the SDK afterwards, as it would go on refreshing the same pairing.
- **By logging in to Muse in a browser**, as [MuseKnock](https://github.com/Code-Hex/MuseKnock) does. It needs no Bluetooth, but uses the login API of the Muse website, which is not part of the SDK and may change without notice. Your password or login code also passes through the server that does it, so only do this with a server of your own.

Keep the pairing like a password.

## Keep the pairing fresh

The tokens change with every refresh, so an environment variable is not enough. Start from one if you like, but keep the pairing where it can be written. Then refresh it every 3 hours, for example from a cron job:

```ts
import { refreshMusePairing } from '@mcp-events-polyfill/muse-connector'

await pairings.put(principal, await refreshMusePairing(await pairings.get(principal)))
```

**Refresh a pairing in one place only.** Muse takes the newest refresh token and the one before it. When two places refresh at the same time, the one you saved may be older than that, and you have to pair again.

## When Muse is asleep

Muse sleeps when nobody uses it. A message sent then is **not** delivered: the connector asks Muse to wake up and rejects. The bridge does not send it again by itself, so do that a little later from `onNotifyFail`, for example with a queue:

```ts
const bridge = createEventsBridge({
  // ...
  onNotifyFail: (error, { principal, text, id }) => queue.send({ principal, text, id }),
})
```

The event itself stays stored for the agent to read either way.

## Whose Muse

Meta's [SDK terms](https://gadgets.muse.ai/sdk-terms) allow personal, non-commercial use with your own Muse, and tell you not to share your SDK token. So this suits a server of your own that notifies your own Muse. Read the terms before you ask others for their pairings.

## License

MIT, except for the files that name Meta at the top. Those are ported from the Muse Gadget SDK and stay under the [Apache License 2.0](LICENSE-APACHE). Each says what was changed.
