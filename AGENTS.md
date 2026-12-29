# Instructions for coding agents

open-ring is a browser app that reads an aaboRing over Bluetooth. TypeScript, Vite, plain DOM and SVG, no framework. Readings stay in the browser unless the person creates an optional account, which stores an encrypted copy in Cloudflare D1.

## Commands

```bash
npm install
npm run dev      # development server, with accounts and a local database
npm test         # all tests, no ring needed
npm run build    # type check, then the site and Worker in .cloudflare/output/
```

Run `npm test` and `npm run build` before you call a change finished.

## Map

| Path | Job |
|---|---|
| `src/core/` | Code shared by every ring, with no knowledge of any of them |
| `src/core/session.ts` | `Session`: message order, timeouts, disconnects |
| `src/core/transport.ts` | `Transport`, `RingError`, and `guard()`, which blocks any message a ring doesn't allow |
| `src/core/bluetooth.ts` | Web Bluetooth: the ring picker, and matching a device to a ring |
| `src/rings/types.ts` | `RingDefinition` and `Ring`: what each ring must provide, and the shape of readings |
| `src/rings/index.ts` | The list of rings, and `openRing()` |
| `src/rings/nexring/` | The aaboRing family: definitions, client, message parsers, and what the official app changes |
| `src/rings/colmi/` | The Colmi R02 family, used by boAt. Heart rate, steps and battery only. It never erases. |
| `src/store.ts` | IndexedDB storage, CSV and JSON export |
| `src/account.ts`, `src/account-panel.ts` | Optional account: sign-in and sync, and its dialog |
| `src/preferences.ts`, `src/preferences-panel.ts` | Steps goal, units and clock style, and their dialog. They change what is shown, never what is stored or exported. `preferencesCopy` keeps them the same as the account's. |
| `src/app-log.ts`, `src/import-panel.ts` | Imports readings from the official app's log files, and the part of the Data dialog that does it. Stored apart from ring readings, under the model `aaboring-app`. |
| `src/clean-up.ts` | Erases the ring's history after the account proves it holds a copy |
| `src/vault.ts` | Key derivation and encryption. Changing it locks people out of stored readings. |
| `cloudflare.config.ts` | Worker settings. Cloudflare commands use the `cf` CLI, not Wrangler. |
| `worker/index.ts`, `worker/migrations/` | The `/api/` Worker and its D1 tables. Never edit a published migration. |
| `index.html`, `src/landing.ts`, `src/landing.css` | The landing page, at `/`. Shows only sample data. Update its list of rings when support changes, and `rings/index.html`. |
| `rings/`, `guides/`, `privacy/`, `src/guide.css`, `src/frame.ts` | Reading pages, without script, and the header and footer they share |
| `src/site.ts` | The site's address, its list of pages, and what search engines are told. A new page needs an entry here. |
| `app/index.html`, `src/main.ts`, `src/style.css` | The app, at `/app/` |
| `src/charts.ts`, `src/base.css` | The dial, the charts, colours and buttons, shared by both pages. The app is always dark and the landing page always light. Each measure has one of three colours: heart, breath or body. |
| `src/trends.ts` | One summary per day, and the trends charts. Values are readings the ring sent, not averages. |
| `src/sample.ts` | Made-up data for the demo |
| `test/` | Same layout as `src/`. `fake-ring.ts` simulates a radio link; `toy-ring.ts` is a tiny ring with its own protocol. |
| `docs/PROTOCOL.md` | The NexRing message format. Update it with any protocol change. |
| `docs/COLMI.md` | The same for boAt and other Colmi-family rings |
| `docs/ADDING_A_RING.md` | Other models and how to support them |
| `docs/ACCOUNTS.md` | What accounts store, how, and how to publish |
| `docs/SLEEP.md` | Plan for estimating sleep. Not built. |
| `docs/SEO.md` | Plan for search and AI answers |
| `tools/search-console/` | MCP server that reads Google Search Console. Not part of the site. |
| `docs/HARDWARE.md`, `docs/COMPANY_APP.md` | Background facts and their sources |
| `brand/`, `public/`, `scripts/brand.mjs` | Logo, favicons, posters and GIFs. Edit the script, then run `npm run brand`. |
| `src/images/`, `scripts/render-ring.mjs` | The landing page's ring pictures, drawn by code. Edit the script, then run `npm run render`. They are illustrations, so never present them as a maker's product. |

The page and `src/core/` must not import from a ring's folder. The page reaches rings only through `src/rings/index.ts` and the types.

## Rules

1. **Send only commands that read, with one exception.** `isReadOnly()` in each ring's definition decides what may be sent, and `guard()` enforces it. Always open rings with `openRing()`. The exception is `isHistoryErase()`, on tested rings: `src/clean-up.ts` erases the ring's history once the signed-in person's account has returned every reading just copied. Never call it from anywhere else, weaken that check, or widen either list to a command that writes, resets, restarts or changes settings. The commands to avoid are listed in `docs/PROTOCOL.md`. Never write to service `FEF5`.
2. **Never invent readings.** Missing values stay `null`. Don't smooth, clamp or estimate. The one estimate is distance, in `src/preferences.ts`: steps times a step length the person enters, always shown as "about" and never stored. `officialApp.changes()` only labels records; it must not alter them. Imported logs don't say if the ring was worn, so that is `null` too: never treat it as worn or not worn.
3. **Keep data local unless the person has an account.** Send nothing before they sign in. The only network calls are to this site's own `/api/`, from `src/account.ts`. Readings, ring addresses and preferences must be encrypted in the browser first, and the password must never be sent. No analytics or remote fonts. The build sets a content security policy with `connect-src 'self'`; don't loosen it.
4. **No personal data in the repo.** No real serial numbers, Bluetooth addresses or health readings, in code, tests, docs or commit messages. `fe 87` and `fe 88` messages identify a ring.
5. **No vendor code or keys.** Describe behaviour in your own words.
6. **Mark evidence.** Protocol facts are **Seen** (on a ring) or **Read** (in the app's code). Never turn Read into Seen without a real ring.

## Easy to get wrong

- The guides repeat facts from `docs/`. When one changes, change both, and `updated` in `src/site.ts`.
- A ring's `id` is saved with every reading. Never change one, or `APP_MODEL` and the negative record ids in `src/app-log.ts`.
- Imported readings must stay recognisable (`isImported()`), and never replace or outrank the ring's own.
- The official app's logs hold a sign-in token and account details. Never add a real one to the repo.
- NexRing numbers are little-endian, but the address in the `87` reply is reversed.
- Colmi-family rings keep local time with no zone, and their clock may be years out. Never set it: that is a write.
- One notification can hold several 20-byte frames. `Session` splits them with the ring's codec.
- The acknowledgement (`80`) can arrive before or after the data. Battery sends none.
- Oxygen outside 70 to 100 means no reading.
- The ring handles one connection, and `Session.exclusive()` runs one job at a time. Keep it that way.
- Leaving a measurement must turn the sensor off, including on disconnect.
- A free Worker gets 10 ms of CPU per request, so slow hashing belongs in the browser.
- The build's security policy blocks inline styles, so set SVG attributes or classes, not `style=""`.
- Signing out deletes the readings and resets the preferences in this browser, so the next person's account can't pick them up.
- Web Bluetooth needs a click, HTTPS or localhost, and Chrome or Edge. It doesn't work in embedded browser panes, so passing tests don't prove that a real ring connects. Say which of the two you checked.

## Style

Write docs and interface text in plain, short sentences. Say what is tested and what isn't. Avoid new dependencies unless they clearly earn their place.
