# Contributing

Reports from other rings and firmware versions help most, and need no code. To add a ring, follow [Adding another ring](docs/ADDING_A_RING.md).

## Set up

You need Node.js 22.19 or later (22, 24 or 26).

```bash
npm install
npm run dev
```

Before opening a pull request, run:

```bash
npm test
npm run build
```

GitHub runs both on every pull request too.

You can work on most of the app without a ring: the page has sample data, and the tests use a simulated link in [`test/fake-ring.ts`](test/fake-ring.ts).

## Keep it safe for the ring

The ring accepts commands that erase its history, reset it, or change its serial number. Only the history erase is in this project, and only `src/clean-up.ts` may use it, after an account has returned every reading. None of the others belong here.

- Each ring's definition has an `isReadOnly()` check, and [`guard()`](src/core/transport.ts) blocks every message that fails it, except a tested ring's exact history erase (`isHistoryErase()`). Allow a command only if you can show that it just reads.
- Never write to the `FEF5` firmware update service.
- Don't add the vendor's login exchange or its keys.

Something useful that changes the ring, such as setting its clock, needs an issue and agreement first.

## Show readings honestly

- Show what the ring sent. Never fill a gap with an invented or estimated value.
- If you must interpret a value, say so in the docs and keep the original bytes.
- Don't make medical claims.

## Remove personal data

This applies to issues, tests, commits and screenshots.

| Message starts with | Contains |
|---|---|
| `fe 87` | Bluetooth address |
| `fe 88` | Serial number |
| `fe 82`, `fe 83`, `fe 85`, `fe 91`, `fe 92`, `fe cb` | Health readings |

Other replies from rings we haven't tested may hold personal data too. The end of the ring's Bluetooth name is part of its address, so write `SR09_XXXX`.

Replace the values, then recalculate the last byte (the XOR of the first 19) so the message is still valid. Use made-up values in tests.

## Don't add vendor code

Describe how the official app behaves in your own words. Don't commit or link to its APK, decompiled code, libraries, images or keys.

## State your evidence

In the docs, mark protocol facts **Seen** (observed on a ring, with model and firmware) or **Read** (found in the app's code, with version). If you're guessing, say so.

## Licence

open-ring uses the [MIT License](LICENSE). By contributing, you agree that your work is released under it, and you confirm that you have the right to share it. There is nothing to sign.
