# Findings about the aaboRing app

Why this project exists, and what to know if you compare its numbers with the official app.

**How we know.** We read the code of the aaboRing Android app, version 3.0.50, in December 2026. We did not record its network traffic, and we did not compare its screens with raw ring data. So these notes say what the code does, not what we watched happen. Other versions, and the iPhone app, may differ. aabo has not reviewed these notes. Corrections are welcome.

## Readings are changed before they are stored

The library that handles SR09 history replaces some values. Oxygen from 70% to 94% becomes a **random** number from 95 to 98. A resting heart rate of 111 or more is divided down, so 130 becomes 86. The full list is in [the protocol notes](PROTOCOL.md#changes-the-official-library-makes).

Why it matters: low oxygen and high resting heart rate are the readings people most want to notice.

What we can't say:

- **Why it's done.** Optical sensors do misread, for example by counting each beat twice, and lowering high heart rates may be meant to fix that. We have no explanation for the random oxygen values.
- **What you see on screen.** We found no later code that sets these values again, but we did not read the whole app.
- **Newer rings.** They use a different library. We found no random numbers in it. It does treat a ring as not worn when single-beat rates are all 190 or more. We have not read the rest closely.

## The ring's history is erased after syncing

After it copies the history, the app tells the ring to erase it. The copy left on your phone holds the changed values, so the original readings are gone. **Copy with open-ring first** if you use both.

## The code sends personal data to analytics companies

The app starts three outside services when it opens: Sentry (error reports), AppMetrica (usage analytics, from Yandex) and Bugfender (remote logs). In the startup code we read, nothing waits for consent.

| Data | Sent to | Applies to |
|---|---|---|
| Phone number as the profile ID, plus name, email and user ID | AppMetrica and Sentry | Signed-in users, each time the app comes to the front |
| Ring serial number, Bluetooth address and firmware | AppMetrica | Signed-in users |
| The full sleep analysis result, in an event named `sleep_analysis_result` | AppMetrica | Newer rings. We did not find this on the SR09 path. |

Sleep records are also uploaded to aabo's own servers. That is normal for an app with accounts.

The app keeps its own log files on the phone for five days, and some lines include health data. The app has a feature to share these files, so check them before sending one to anyone. In the files we looked at, some lines also held an `api_token` for the app's server, the ring's address and its serial number.

## What the log files hold

**Seen** in six files from one phone, app version 3.0.50, in December 2026. They are text files named `log_2026-01-31_1.txt`, one per day. open-ring imports three lists from them. Each is JSON at the end of a line, with `a` as Unix time in milliseconds and `b` as the value.

| Line contains | Reading | Covers |
|---|---|---|
| `getFingerTemperatureList SDK result`, `getFingerTemperatureList result` | Skin temperature, °C | About two weeks, or one day |
| `getHrList SDK result` | Heart rate | The day shown in the app |
| `getStepsList SDK result` | Running step total | The day shown in the app |

- Readings are about five minutes apart. The same list is logged again each time the app loads a day.
- The ring's address is on other lines, as `btMac`, `macAddress` or `bluetoothAddress`.
- Nothing says whether the ring was worn or charging, so open-ring stores that as unknown.
- Oxygen, breathing and variability readings are not listed, only how many there were or that they were requested.
- `NexRing sleep data item payload` lines hold sleep sessions with stages. open-ring counts them but doesn't import them.
- The lists come from the library that changes readings, so heart rates may already be changed. We have not compared them with the ring's own records.
- We found no original ring messages, so imported readings have an empty `raw`.

## What open-ring does instead

- It needs no account. Readings leave the browser only if you create one, and they are encrypted first. The built page's security policy blocks requests to any other site. See [Accounts](ACCOUNTS.md).
- It shows what the ring sent, keeps the original bytes in exports, and marks records the official library would change.
- It erases the ring's history only if you are signed in, and only after your account has returned an exact copy of every reading.

Raw does not mean correct. Neither app is a medical device.

## Checking this yourself

Use your own copy of the app. Look for `kotlin.random` in the `lib.linktop.nexring` package, and for calls to `AppMetrica.reportEvent` and `AppMetrica.setUserProfileID`. Names inside the app are shortened and change with each version. Please don't post the app, its code or any keys found in it here.
