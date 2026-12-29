# Accounts

Accounts are optional. Without one, open-ring sends nothing anywhere. With one, it keeps an encrypted copy of your readings and preferences on the site's server, so you can see them in another browser.

## What the server can see

| Stored | Readable by the server |
|---|---|
| Username, and when the account was created | Yes |
| When and how much you upload | Partly: it sees requests as they arrive, and stores their sizes |
| Readings, ring addresses and models | No, encrypted |
| Preferences, such as a steps goal | No, encrypted |
| Password | No, it never leaves the browser |

Cloudflare runs the server and handles your IP address, as it does for the page itself. The Worker uses the address to limit sign-in attempts and does not store it.

This protects stored readings if the database leaks. It can't protect you from whoever runs the site, because they could change the page's code. If that matters to you, host your own copy or don't use an account.

**Nobody can reset a password.** It unlocks the readings, so losing it means losing what is stored. You can change it while you know the current one.

## Changing the password

Sign in, choose your username, then **Change password**. You need the current password.

- The readings are not encrypted again. They are locked with a random data key, and only the server's encrypted copy of that key is replaced.
- The old password stops working, and every other browser has to sign in again. Those browsers keep their readings.
- If the connection drops at the wrong moment, the page says it couldn't confirm the change. Try the new password first, then the old one.
- The data key stays the same. If someone had your old password and already copied your encrypted key, changing the password doesn't lock them out of that copy. Database backups also keep the old encrypted key for up to 7 days.

## How it works

1. The browser stretches the password with PBKDF2 (600,000 rounds), then splits the result into two keys. One proves who you are. The server stores only its SHA-256 hash.
2. The other key encrypts a random data key. The server stores that encrypted key and returns it when you sign in.
3. The data key encrypts batches of up to 500 readings (gzip, then AES-GCM). The browser keeps this key in a form that page code can use but not read out.
4. To change the password, the browser fetches the encrypted data key with the current password, unlocks it, and encrypts it for the new one. The server swaps it only if the current password was right, and ends every earlier sign-in.
5. To sync, the browser first brings preferences together (see below). It then fetches batches it hasn't seen, and uploads the readings that aren't in the account yet.

The code is in [`src/vault.ts`](../src/vault.ts), [`src/account.ts`](../src/account.ts) and [`worker/index.ts`](../worker/index.ts).

## What each action does

| Action | This browser | Account | Other browsers |
|---|---|---|---|
| Sign in or create account | Adds its readings to the account | Gains them | Get them at their next sync |
| Sign out | Uploads what is left, then deletes its readings and resets its preferences | No change | No change |
| Change password | No change | Same readings, new password | Must sign in again |
| Delete saved readings | Deleted | Deleted | Keep their copies |
| Delete account | Kept | Deleted | Keep their copies |

It syncs when the page opens, after each copy from the ring (which starts when a ring connects), and when you choose **Sync now**. A sign-in lasts 90 days.

## Preferences

The account holds one encrypted copy of your preferences. A change is saved to it at once, and other browsers get it at their next sync.

- If two browsers changed different preferences, both changes are kept. If they changed the same one, the last to sync wins.
- When a browser signs in to an account that already has preferences, it takes those.
- A change made while offline, or after a sign-in expired, is saved at the next sync.
- Deleting saved readings doesn't touch preferences.

## Clearing the ring

If you are signed in, open-ring erases the ring's stored history after each copy, to make room. This can't be undone, so it happens only when all of these are true:

1. The ring is a tested model, and every record it said it had arrived.
2. The readings were uploaded. The browser then fetches them back, unlocks them and finds an exact copy of each one.
3. The ring still holds the same number of records and the same last record. The erase command removes everything, so anything newer would be lost.

Deleting readings and signing out wait while the last checks and the erase run, in every tab.

If any check fails, the ring keeps its history and the next copy tries again. If another browser has deleted these readings from your account, they are not uploaded a second time, so the ring keeps its history until you sign out and in again. If you sign in after copying, choose **Copy history** to clear the ring.

After this, your account and this browser hold the only copies, and the official app can't sync those readings. To keep history on the ring, stay signed out.

Tested with a simulated ring. The erase command has not been tried on a real one.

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
3. Test, build, set up the tables, and publish:
   ```bash
   npm run deploy
   ```
   If a test fails, it stops there: the live tables and the site stay as they were.

If Cloudflare publishes from GitHub, open the Worker's build settings in the dashboard. Leave the build command empty and set the deploy command to `npm run deploy`, which runs the tests first. The default, `npx wrangler deploy`, does not work with this project. For preview builds, use `npx cf previews deploy`. The build's API token needs permission to edit D1.

Change the Worker's settings in `cloudflare.config.ts`, not in the dashboard. After a dashboard change, `cf deploy` stops so that it doesn't overwrite it, and automatic publishing fails with "conflicts". To recover, compare the settings, then publish once with `npm test && npm run build && npx cf deploy --prebuilt --force`.

To change the tables, add a new numbered file in `worker/migrations/`. Never edit one that has been published.

## Free plan limits

As of December 2026, Cloudflare's free plan allows 500 MB for each database, 100,000 written rows a day, and 100,000 Worker requests a day. Past a daily limit, syncing fails until midnight UTC, and readings wait in the browser.

Each account can hold 20 MB. Anyone who can open the site can create an account, so watch the database size if you host it publicly.
