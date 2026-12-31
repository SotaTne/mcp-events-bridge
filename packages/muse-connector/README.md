# @mcp-events-polyfill/muse-connector

Will send event notifications to your Muse, from serverless hosts too.

> **Built with reference to [MuseKnock](https://github.com/Code-Hex/MuseKnock) by Code-Hex**, which showed that a Worker can open a connection to Muse for one message and close it again. No code is taken from it.
> The protocol is ported from Meta's [Muse Gadget SDK](https://github.com/facebookincubator/muse-gadget-sdk) (Apache 2.0).
> Not affiliated with or endorsed by either.

**Not usable yet.** So far it only has the encryption and the messages. Opening the connection comes next. Nothing here has been tried with a real Muse.

## What is in it

| Folder | What it does |
| --- | --- |
| [noise](src/noise/handshake.ts) | The `Noise_XX_25519_AESGCM_SHA256` handshake, and encrypting what follows it |
| [messages](src/messages/requests.ts) | How requests to Muse and its answers are written inside the encryption |

It has no dependencies and uses only the standard Web Crypto API, so it runs on Node.js and on Cloudflare Workers.

## License

MIT, except for the files that name Meta at the top. Those are ported from the Muse Gadget SDK and stay under the [Apache License 2.0](LICENSE-APACHE). Each says what was changed.
