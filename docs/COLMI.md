# Colmi-family Bluetooth protocol

Used by the boAt Smart Ring Active, and by the Colmi R02 and its relatives. **Seen** means observed on one boAt ring (hardware `R02BO_V1.0`, firmware 1.00.05). **Read** means taken from other open-source projects that describe this family: [colmi_r02_client](https://github.com/tahnok/colmi_r02_client) and [Gadgetbridge](https://codeberg.org/Freeyourgadget/Gadgetbridge). No code from them is included here.

## Connection

| | | |
|---|---|---|
| Name | `boAtring Active_` and four characters | Seen |
| Service | `6E40FFF0-B5A3-F393-E0A9-E50E24DCCA9E` | Seen |
| Write to | `6E400002-…`, with or without a response | Seen |
| Listen on | `6E400003-…` | Seen |
| Pairing | None needed | Seen |
| Also present | `DE5BF728-D711-4E47-AF26-65E3012A5DC7`, for longer messages: oxygen and sleep history. Not used. | Seen |

## Messages

16 bytes: the command, 14 bytes of data filled with zeros, then the sum of the first 15 bytes, keeping the low 8 bits. Numbers are little-endian. Replies start with the same command. Seen. A refusal sets the command's top bit. Read.

| Command | Data | Reply | |
|---|---|---|---|
| `03` battery | none | Percent, then `01` if charging | Seen |
| `43` steps | Days ago, `0F 00 5F 01` | `F0`, number of entries. Then one message for each entry. `FF` if there are none. | Seen |
| `15` heart rate history | Midnight of the day, as if local time were UTC, in Unix seconds | `FF` if there is none | Seen |
| | | `00`, number of messages, minutes between readings. Then `01`, the day, 9 readings. Then `02` and up, 13 readings each. `0` means no reading. | Seen |
| `69` measure | `01` heart rate, `01` start | `01`, error code, beats per minute. It repeats while measuring. | Read, except as below |
| `6A` stop measuring | `01` heart rate | Nothing | Seen |

The day of heart rates we saw had 24 messages, so one place for every 5 minutes, although the ring was set to measure every 30. Other spacings are Read.

On a charger, the ring answered `69` by repeating the request, and sent no heart rate.

A step entry, counting the command as byte 0:

| Byte | Meaning |
|---|---|
| 1 to 3 | Year, month and day. Decimal digits, so `17` hex is the 17th. |
| 4 | Quarter hours since midnight. Entries start on full hours. |
| 5, 6 | Position of this entry, and how many there are |
| 7, 8 | Calories |
| 9, 10 | Steps in that hour |
| 11, 12 | Distance in metres |

This firmware did not answer `39` (variability history). It had no stress, oxygen or sleep records to send.

## The clock

The ring keeps local time without a zone. It loses the right date if the battery runs flat. Ours was more than two years behind. Setting the clock is a write (`01`), so open-ring doesn't do it. The official app should set it when it syncs, but we haven't checked that.

open-ring works out the ring's date from its step entries, because those come with both a date and a number of days ago. If that is more than a day out, it asks for heart rates by the ring's dates, and warns that the times are wrong. On the ring's current day it copies only what came before the hour of the latest step entry, because the clock must have reached that hour. Later readings are left out: that hour's steps can still grow, and later heart rate slots can hold an older day's readings. If the current day has no step entries, the whole day is left out. With no step entries, it can't tell.

## How it is stored

- The app expects a running step total, so each day's hourly counts are added up from zero. The hour in progress is left out until it ends.
- The ring doesn't say when it was worn, or if it was charging, so both stay unknown.
- The last eight days are copied. Nothing is erased.

## Never send

`01` sets the clock. `08` switches the ring off. `FF` resets it. `16`, `2C`, `36` and `38` read settings with `01` and change them with `02`; open-ring sends neither.
