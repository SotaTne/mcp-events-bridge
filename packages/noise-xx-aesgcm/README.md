# noise-xx-aesgcm

The `Noise_XX_25519_AESGCM_SHA256` handshake of the [Noise Protocol](https://noiseprotocol.org/noise.html), with nothing but the Web Crypto API.

Two sides that share no secret yet agree on keys, then encrypt what they send each other. It has no dependencies, and runs on Node.js 24 and Cloudflare Workers. How the bytes travel, such as over a WebSocket, is up to you.

Not published yet, and not reviewed by a security expert.

## Use

The side that connects:

```ts
import { startHandshake } from 'noise-xx-aesgcm'

const { opening, finish } = await startHandshake()
await send(opening)
const { closing, channel } = await finish(await receive())
await send(closing)

await send(await channel.encrypt(new TextEncoder().encode('Hello')))
```

The side it connects to:

```ts
import { answerHandshake } from 'noise-xx-aesgcm'

const { answer, finish } = await answerHandshake(await receive())
await send(answer)
const { channel } = await finish(await receive())

console.log(new TextDecoder().decode(await channel.decrypt(await receive())))
```

## Know who the other side is

**The handshake succeeds with anyone.** It only proves that the other side owns the key it shows. Without a check, someone in between can talk to both sides. So give each side a key pair that stays the same, and compare `theirKey` with the one you expect:

```ts
const keyPair = await crypto.subtle.generateKey('X25519', false, ['deriveBits'])

const { theirKey, channel } = await finish(answer)
```

Leave it out only when something else says who the other side is, such as TLS.

## Limits

- Only this one variant of Noise. For `Noise_XX_25519_ChaChaPoly_SHA256`, see [@libp2p/noise](https://www.npmjs.com/package/@libp2p/noise).
- Messages must arrive in order, none left out.
- A message is at most 65,535 bytes once encrypted, as the specification says.

## License

[Apache License 2.0](LICENSE). Ported from Meta's [Muse Gadget SDK](https://github.com/facebookincubator/muse-gadget-sdk). Each file says what was changed. Not affiliated with or endorsed by Meta.
