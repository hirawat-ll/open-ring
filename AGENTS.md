# Instructions for coding agents

open-ring is a browser app that reads an aaboRing over Bluetooth. TypeScript, Vite, plain DOM and SVG, no framework. Everything stays in the browser.

## Commands

```bash
npm install
npm run dev      # development server
npm test         # all tests, no ring needed
npm run build    # type check, then static site in dist/
```

Run `npm test` and `npm run build` before you call a change finished.

## Map

| Path | Job |
|---|---|
| `src/core/` | Code shared by every ring, with no knowledge of any of them |
| `src/core/session.ts` | `Session`: message order, timeouts, disconnects |
| `src/core/transport.ts` | `Transport`, `RingError`, and `guard()`, which blocks any message a ring doesn't list as read-only |
| `src/core/bluetooth.ts` | Web Bluetooth: the ring picker, and matching a device to a ring |
| `src/rings/types.ts` | `RingDefinition` and `Ring`: what each ring must provide, and the shape of readings |
| `src/rings/index.ts` | The list of rings, and `openRing()` |
| `src/rings/nexring/` | The one supported family: definitions, client, message parsers, and what the official app changes |
| `src/store.ts` | IndexedDB storage, CSV and JSON export |
| `src/charts.ts`, `src/main.ts`, `src/style.css`, `index.html` | The page |
| `src/sample.ts` | Made-up data for the demo |
| `test/` | Same layout as `src/`. `fake-ring.ts` simulates a radio link; `toy-ring.ts` is a tiny ring with its own protocol. |
| `docs/PROTOCOL.md` | The NexRing message format. Update it with any protocol change. |
| `docs/ADDING_A_RING.md` | Other models and how to support them |
| `docs/HARDWARE.md`, `docs/COMPANY_APP.md` | Background facts and their sources |
| `brand/`, `public/`, `scripts/brand.mjs` | Logo, favicons, posters and GIFs. Edit the script, then run `npm run brand`. |

The page and `src/core/` must not import from a ring's folder. The page reaches rings only through `src/rings/index.ts` and the types.

## Rules

1. **Send only commands that read.** `isReadOnly()` in each ring's definition decides what may be sent, and `guard()` enforces it. Always open rings with `openRing()`. Never widen the list to a command that writes, resets, erases, restarts or changes settings. The commands to avoid are listed in `docs/PROTOCOL.md`. Never write to service `FEF5`.
2. **Never invent readings.** Missing values stay `null`. Don't smooth, clamp or estimate. `officialApp.changes()` only labels records; it must not alter them.
3. **Keep data local.** No analytics, remote fonts or network calls. The build sets a content security policy with `connect-src 'none'`; don't loosen it.
4. **No personal data in the repo.** No real serial numbers, Bluetooth addresses or health readings, in code, tests, docs or commit messages. `fe 87` and `fe 88` messages identify a ring.
5. **No vendor code or keys.** Describe behaviour in your own words.
6. **Mark evidence.** Protocol facts are **Seen** (on a ring) or **Read** (in the app's code). Never turn Read into Seen without a real ring.

## Easy to get wrong

- A ring's `id` is saved with every reading. Never change one.
- NexRing numbers are little-endian, but the address in the `87` reply is reversed.
- One notification can hold several 20-byte frames. `Session` splits them with the ring's codec.
- The acknowledgement (`80`) can arrive before or after the data. Battery sends none.
- Oxygen outside 70 to 100 means no reading.
- The ring handles one connection, and `Session.exclusive()` runs one job at a time. Keep it that way.
- Leaving a measurement must turn the sensor off, including on disconnect.
- Web Bluetooth needs a click, HTTPS or localhost, and Chrome or Edge. It doesn't work in embedded browser panes, so passing tests don't prove that a real ring connects. Say which of the two you checked.

## Style

Write docs and interface text in plain, short sentences. Say what is tested and what isn't. Avoid new dependencies unless they clearly earn their place.
