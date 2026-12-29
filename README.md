<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/banner-dark.png">
  <img src="brand/banner.png" alt="open-ring. See what your ring actually recorded." width="100%">
</picture>

# open-ring

Read your aaboRing over Bluetooth, in your browser. No app install, and no account needed.

- Live heart rate, blood oxygen and heart rate variability
- Copies the history stored on the ring as soon as it connects: heart rate, HRV, oxygen, breathing, skin temperature, steps
- Shows what the ring sent, without smoothing or made-up values
- Shows trends across weeks: low heart rate, HRV, skin temperature and steps for each day
- Lets you choose a steps goal, °C or °F, km or miles, and a 12 or 24-hour clock
- Marks each reading that the official app's code would change
- Imports skin temperature, heart rate and steps from the official app's log files, kept apart from the ring's own readings
- Keeps everything in your browser, with CSV and JSON export
- Optional account that stores an encrypted copy of your readings and preferences, to use in other browsers

Unofficial, and not connected with aabo. Not a medical device.

![The app showing a day as a ring, then charts of heart rate, variability and oxygen](brand/demo.gif)

*The demo uses the app's built-in sample data, which is made up.*

## Run it

You need Node.js 22.19 or later (22, 24 or 26), and Chrome or Edge on a computer or Android phone. Safari, Firefox and all iPhone browsers lack Web Bluetooth.

```bash
npm install
npm run dev
```

Open the address it prints, choose **Open the app**, then **Connect ring**. If the ring isn't in the list, close the aaboRing app or turn off Bluetooth on your phone: the ring talks to one device at a time.

`npm test` runs the tests and `npm run build` makes the site. The page's files go in `.cloudflare/output/v1/workers/default/assets/`. Host them over HTTPS, which Web Bluetooth requires. They work on any static host, but accounts need Cloudflare: `npm run deploy` publishes both, after the one-time setup in [Accounts](docs/ACCOUNTS.md#publish-it). Pushes to `main` are built and published automatically by Cloudflare.

## What works

Tested on one ring: model SR09, firmware 1.4.4.

| | Status |
|---|---|
| Device info, battery, skin temperature | Read from a real ring |
| Live measurement | Read from a real ring |
| History, HRV records (type `92`) | Read from a real ring |
| History, oxygen records and older types (`82`, `91`) | From reading the app's code, not yet seen from a ring |
| Connecting and copying history in Chrome | Done with a real ring, in December 2026 |
| Connecting from Edge | Not tried. It uses the same Web Bluetooth feature. |
| Clearing the ring after saving to an account | Tested with a simulated ring only |
| Accounts | Tested with automated tests and a local database, not with a real ring |
| Sleep times | Not built. There is [a plan](docs/SLEEP.md). |
| Sleep stages, workouts, clock setting | Not built |

The boAt Smart Ring Active has early support, for battery, steps and heart rate. Battery, steps and stored heart rate were read from one real ring. Live heart rate is written from other projects' notes and not yet seen from a boAt ring. It has been connected in Chrome. See [its protocol](docs/COLMI.md).

Ultrahuman rings are planned, and not supported yet.

Newer aabo rings use the same basic messages, but nobody has tried them. Each ring is one small definition, so support is easy to add: see [Adding another ring](docs/ADDING_A_RING.md).

## It reads, and clears only what is saved

Without an account, open-ring only reads. Copying leaves the history on the ring, so aaboRing can still sync.

If you are signed in, open-ring erases the ring's history after each copy, to make room. First it saves the readings to your account, fetches them back and checks that every one is there. After that, aaboRing can't sync those readings. **The erase command comes from the maker's code and has not been tried on a real ring yet.**

The ring also accepts commands to restart it, reset it and change its settings. This project contains none of them, and a guard blocks every message a ring's definition doesn't allow. Going by its code, aaboRing erases the ring's history after it syncs, so copy first if you use both.

## Where your readings go

They stay in your browser unless you create an account. If you do, the browser encrypts them before uploading, and the server can't read them. Nobody can reset the password, so losing it means losing the stored copy. See [Accounts](docs/ACCOUNTS.md).

The built page's security policy blocks requests to every other site, blocks form posts, and lets the page load only its own files.

## Why values can differ from aaboRing

The Bluetooth library inside aaboRing 3.0.50 changes some history values before storing them. For example, oxygen from 70% to 94% becomes a random number from 95 to 98. We found this by reading the app's code, and have not compared the two apps' screens. See [Findings about the aaboRing app](docs/COMPANY_APP.md), which also covers where its code sends personal data.

open-ring makes two interpretations of its own. Oxygen values outside 70 to 100 are shown as no reading, because the ring uses them that way. Step totals in older record types are scaled by 2/3, as the library does. Distance is an estimate: the steps the ring counted, times the step length you enter. Without a step length, no distance is shown. The exports include each original message in the `raw` column.

Raw isn't always right, either. Optical sensors do misread, for example by counting each beat twice. That may be why the library lowers high resting heart rates.

## Documentation

| | |
|---|---|
| [Ring hardware](docs/HARDWARE.md) | Sensors, Bluetooth services, limits, and how we know |
| [Bluetooth protocol](docs/PROTOCOL.md) | Every message this project uses |
| [Adding another ring](docs/ADDING_A_RING.md) | Other models, and how to test and support yours |
| [Accounts](docs/ACCOUNTS.md) | What is stored, how it is encrypted, and how to host it |
| [Findings about the aaboRing app](docs/COMPANY_APP.md) | Changed readings, erased history, analytics |
| [Search and AI answers](docs/SEO.md) | How people should find the site, and what is done |
| [Search Console server](tools/search-console/README.md) | Lets an AI assistant read the site's search data |
| [Logo and artwork](brand/README.md) | Which file to use where, and how to rebuild them |
| [Contributing](CONTRIBUTING.md) | Setup and rules, including removing personal data |
| [AGENTS.md](AGENTS.md) | Instructions for AI coding agents |

## Contributing

Reports from other models and firmware versions help most. **Bluetooth messages contain personal data**, so read [how to remove it](CONTRIBUTING.md#remove-personal-data) before posting any.

## Licence

[MIT](LICENSE). You can use, change and share this freely if you keep the licence notice. It comes with no warranty. The typefaces, Familjen Grotesk and Imbue, have their own licence, the SIL Open Font License, which is included in the built site.

aabo and aaboRing are names of their owner, used here only to say which ring this works with.
