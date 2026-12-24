# Word Assassins

A party game for the web. One person starts a room, and everyone else joins with a link, a QR code or a five-letter room code. People can play on their own phones, share a computer, or mix the two in one game.

## Put it online

You need [Node.js](https://nodejs.org) 22 or newer and a Cloudflare account. The free plan is enough.

```
npm install
npx wrangler login
npm run deploy
```

`wrangler login` opens your browser to sign in. The first deploy may ask you to pick a `workers.dev` subdomain. When it finishes it prints your address, such as `https://word-assassins.your-name.workers.dev`.

To use your own domain, open the Worker in the Cloudflare dashboard and add the domain in its settings.

## Try it on your computer first

```
npm run dev
```

Open http://localhost:8787. Use a private window for each extra device you want to pretend to have. `npm test` plays full games against that running server.

## How devices work

- **Own phone:** a player joins with their name and can look at their assignment again at any time.
- **Shared computers:** open the room on as many computers as you like and choose "Use as a shared computer". Adding a second player on a device also turns it into one. Everyone added there can use any shared computer, and nobody is tied to a particular one.
- **Envelopes on shared computers:** each opens once, then locks on all of them until that player gets a new target.
- **Changing devices:** "Move a player to their own phone" makes a link that works once.
- **Lost or dead phone:** the host taps the player and picks "Needs to rejoin on another device". The first person with the room code who taps that name gets the seat and can see its assignment.
- **Missing host:** after two minutes without the host, anyone can take over.

Games never expire: a room is kept for as long as it has players in it. Only a room with nobody in it is deleted, after an hour.

## Where things are

| File | What it does |
| --- | --- |
| `src/game.js` | The rules: dealing the ring, eliminations, undo, and what each device may know |
| `src/index.js` | Rooms and live connections |
| `src/words.js` | The kill words. Edit this list to change them |
| `public/` | The pages people see |
| `public/awards.js` | The awards at the end of a game |
| `test/game.mjs` | Full simulated games, including checks on which devices receive each word |

## Credits

Fonts: Alfa Slab One and Archivo, SIL Open Font License. QR codes: qrcode-generator by Kazuhiko Arase, MIT License.
