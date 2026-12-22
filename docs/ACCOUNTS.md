# Accounts

Accounts are optional. Without one, open-ring sends nothing anywhere. With one, it keeps an encrypted copy of your readings on the site's server, so you can see them in another browser.

## What the server can see

| Stored | Readable by the server |
|---|---|
| Username, and when the account was created | Yes |
| When and how much you upload | Partly: it sees requests as they arrive, and stores their sizes |
| Readings, ring addresses and models | No, encrypted |
| Password | No, it never leaves the browser |

Cloudflare runs the server and handles your IP address, as it does for the page itself. The Worker uses the address to limit sign-in attempts and does not store it.

This protects stored readings if the database leaks. It can't protect you from whoever runs the site, because they could change the page's code. If that matters to you, host your own copy or don't use an account.

**Nobody can reset a password.** It unlocks the readings, so losing it means losing what is stored. There is no way to change a password yet either.

## How it works

1. The browser stretches the password with PBKDF2 (600,000 rounds), then splits the result into two keys. One proves who you are. The server stores only its SHA-256 hash.
2. The other key encrypts a random data key. The server stores that encrypted key and returns it when you sign in.
3. The data key encrypts batches of up to 500 readings (gzip, then AES-GCM). The browser keeps this key in a form that page code can use but not read out.
4. To sync, the browser fetches batches it hasn't seen, then uploads the readings that aren't in the account yet.

The code is in [`src/vault.ts`](../src/vault.ts), [`src/account.ts`](../src/account.ts) and [`worker/index.ts`](../worker/index.ts).

## What each action does

| Action | This browser | Account | Other browsers |
|---|---|---|---|
| Sign in or create account | Adds its readings to the account | Gains them | Get them at their next sync |
| Sign out | Uploads what is left, then deletes its readings | No change | No change |
| Delete saved readings | Deleted | Deleted | Keep their copies |
| Delete account | Kept | Deleted | Keep their copies |

It syncs when the page opens, after **Copy history**, and when you choose **Sync now**. A sign-in lasts 90 days.

Cloudflare's D1 can restore a free database to any point in the last 7 days, so deleted data can be recovered by the site's owner for that long. It is still encrypted.

## Run it on your computer

```bash
npm run dev
```

This sets up a local database and serves the page and the account server together. It needs no Cloudflare login. `npm run preview` does the same with the built site, including its security policy.

## Publish it

You need a Cloudflare account. The free plan is enough to start. The project uses Cloudflare's `cf` command, which `npm install` adds. It has its own login, separate from Wrangler's.

1. Sign in:
   ```bash
   npx cf auth login
   ```
2. For your own copy, create a database:
   ```bash
   npx cf d1 create --name open-ring
   ```
   Put its ID in `cloudflare.config.ts`, and in the `db:local` and `db:live` scripts in `package.json`. The ID is not a secret.
3. Build, set up the tables, and publish:
   ```bash
   npm run deploy
   ```

If Cloudflare publishes from GitHub, open the Worker's build settings in the dashboard. Leave the build command empty and set the deploy command to `npm run deploy`. The default, `npx wrangler deploy`, does not work with this project. For preview builds, use `npx cf previews deploy`. The build's API token needs permission to edit D1.

To change the tables, add a new numbered file in `worker/migrations/`. Never edit one that has been published.

## Free plan limits

As of December 2026, Cloudflare's free plan allows 500 MB for each database, 100,000 written rows a day, and 100,000 Worker requests a day. Past a daily limit, syncing fails until midnight UTC, and readings wait in the browser.

Each account can hold 20 MB. Anyone who can open the site can create an account, so watch the database size if you host it publicly.
