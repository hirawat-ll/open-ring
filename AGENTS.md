# Instructions for coding agents

Open Ring is a browser app that reads an aaboRing over Bluetooth. TypeScript, Vite, plain DOM and SVG, no framework. Everything stays in the browser.

## Commands

```bash
npm install
npm run dev      # development server
npm test         # all tests, no ring needed
npm run build    # type check, then static site in dist/
```

Run `npm test` and `npm run build` before you call a change finished.

## Map

| File | Job |
|---|---|
| `src/protocol.ts` | Commands, checksum, parsers. Pure functions, no I/O. |
| `src/client.ts` | `RingClient`: command order, timeouts, history copy, live measurement. Uses the `Transport` interface. |
| `src/web-bluetooth.ts` | The browser's `Transport`, and the ring picker |
| `src/store.ts` | IndexedDB storage, CSV and JSON export |
| `src/charts.ts`, `src/main.ts`, `src/style.css`, `index.html` | The page |
| `src/sample.ts` | Made-up data for the demo |
| `test/fake-ring.ts` | A simulated ring |
| `docs/PROTOCOL.md` | The message format. Update it with any protocol change. |
| `docs/ADDING_A_RING.md` | Other models and how to support them |
| `docs/HARDWARE.md`, `docs/COMPANY_APP.md` | Background facts and their sources |

## Rules

1. **Send only commands that read.** `encode()` rejects anything not in `Command`. Don't bypass it or add a command that writes, resets, erases, restarts or changes settings. The commands to avoid are listed in `docs/PROTOCOL.md`. Never write to service `FEF5`.
2. **Never invent readings.** Missing values stay `null`. Don't smooth, clamp or estimate. `vendorChanges()` only labels records; it must not alter them.
3. **Keep data local.** No analytics, remote fonts or network calls. The build sets a content security policy with `connect-src 'none'`; don't loosen it.
4. **No personal data in the repo.** No real serial numbers, Bluetooth addresses or health readings, in code, tests, docs or commit messages. `fe 87` and `fe 88` messages identify a ring.
5. **No vendor code or keys.** Describe behaviour in your own words.
6. **Mark evidence.** Protocol facts are **Seen** (on a ring) or **Read** (in the app's code). Never turn Read into Seen without a real ring.

## Easy to get wrong

- Numbers are little-endian, but the address in the `87` reply is reversed.
- One notification can hold several 20-byte frames. Use `split()`.
- The acknowledgement (`80`) can arrive before or after the data. Battery sends none.
- Oxygen outside 70 to 100 means no reading.
- The ring handles one connection, and `RingClient` runs one command at a time. Keep it that way.
- Leaving a measurement must turn the sensor off, including on disconnect.
- Web Bluetooth needs a click, HTTPS or localhost, and Chrome or Edge. It doesn't work in embedded browser panes, so passing tests don't prove that a real ring connects. Say which of the two you checked.

## Style

Write docs and interface text in plain, short sentences. Say what is tested and what isn't. Avoid new dependencies unless they clearly earn their place.
