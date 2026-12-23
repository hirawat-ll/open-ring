# aaboRing Bluetooth protocol

Notes for making other software work with the ring. Written from Bluetooth traffic with one SR09 ring (firmware 1.4.4) and from reading the aaboRing Android app 3.0.50. No vendor code is included here.

**Seen** means observed on the ring. **Read** means found in the app's code only.

Related: [hardware](HARDWARE.md), [adding another ring](ADDING_A_RING.md), [findings about the official app](COMPANY_APP.md).

## Connection

| | |
|---|---|
| Name | `SR09_` and the last four digits of the address |
| Service | `1822` (the standard Pulse Oximeter number, but with a private protocol) |
| Characteristic | `66FE`, for writing, reading and notifications |
| Pairing | None needed |
| Also present | `FEF5`, Dialog's firmware update service. Leave it alone. |

Manufacturer data in the broadcast, counting the two company ID bytes: address bytes 1 to 4, colour, size, battery (top bit is charging), then generation in the low four bits. Seen.

## Frames

Every message is 20 bytes. Numbers are little-endian. One notification may hold several frames.

| Byte | Meaning |
|---|---|
| 0 | `FE` |
| 1 | Command, or reply type |
| 2 to 18 | Data, zero-filled |
| 19 | XOR of bytes 0 to 18 |

Most commands also get an acknowledgement, type `80`: byte 2 is the command, and byte 4 is zero if it was accepted. Battery (`11`) sends no acknowledgement, and the acknowledgement can arrive before or after the data.

## Commands used here

| Command | Data | Reply | Status |
|---|---|---|---|
| `05` Measure | `01 01` start, `00 01` stop | `83` every second | Seen |
| `07` Skin temperature | | `85` | Seen |
| `0C` History range | `01` | `81` | Seen |
| `0D` Read history | `01` for everything | `82`, `91` or `92` per record | Seen |
| `0E` Erase history | none, all zeros | `80` | Read |
| `0F` Device info | | `87` | Seen |
| `10` Serial number | | `88` | Seen |
| `11` Battery | | `86` | Seen |

**`0E` can't be undone.** open-ring sends it only as described in [Accounts](ACCOUNTS.md#clearing-the-ring). The message is `FE 0E`, 17 zero bytes, then `F0`. It takes no record range. We read this in [a public copy of the ring maker's own SDK](https://github.com/geoyang/nexRing) from 2023, and nobody has sent it to a ring for this project. We don't know whether it also resets the step counter or record IDs, or how long it takes.

**These change things and are not in this project (all Read):** `03`, `16` and `3C` change measurement settings, `04` sets the clock, `08` shuts down, `09` restarts, `0A` factory resets, `14` writes the serial number, `15` binds the ring to an account.

The app also has a vendor authentication exchange (`1B`, `1C`). The ring tested answers every command above without it.

## Replies

**`87` Device info:** colour 2, size 3, address 4 to 9 (reversed), firmware 10 to 12. Then, with values Seen and meanings Read: charging type 14 (0 magnetic, 1 wireless, 2 NFC), older model number 15, generation 16, features 17 (bit 0 workouts, bit 1 ECG), model 18. See [the model list](ADDING_A_RING.md#which-rings-might-work).

**`88` Serial number:** bytes 2 to 9 as hex digits, leading zeros removed.

**`86` Battery:** charging 4, percent 5, millivolts 6 to 7. If bytes 2 to 3 are not zero they hold millivolts and there is no percentage (Read).

**`85` Skin temperature:** byte 2, as (value + 200) / 10 °C. `00` and `FF` mean none.

**`81` History range:** record count 2 to 3, first ID 4 to 6, last ID 7 to 9.

**`83` Measurement:** oxygen 2, heart rate 3, HRV in ms 4 to 5, state 6 (1 measuring, 2 finished), motion 7 to 8. Oxygen is only meaningful from 70 to 100.

## History records

The ring tested stores one every five minutes.

| Byte | Meaning |
|---|---|
| 2 to 5 | Unix time in seconds |
| 6 | Bit 7 charging, bit 6 worn, bit 5 oxygen record, bit 4 workout, bits 0 to 3 high part of motion. In type `82`, bits 0 to 4 are all motion. |
| 7 | Heart rate |
| 8 | Low byte of motion |
| 9 to 11 | Record ID |
| 12 | Battery percent. The top bit repeats the charging bit. |
| 13 to 15 | Depends on the record, see below |
| 16 | Skin temperature, as in `85` |
| 17 to 18 | Step total. Types `82` and `91` need multiplying by 2/3 (Read). |

Bytes 13 to 15:

- **HRV record** (Seen): byte 13 is `E0`, byte 14 is HRV in ms, byte 15 is breaths per minute. The low three bits of byte 13 extend HRV past 255, in reversed bit order (Read).
- **Oxygen record** (Read): two single-beat heart rates, then oxygen percent.
- **Otherwise** (Read): three single-beat heart rates.

## Changes the official library makes

Found in the bytecode of aaboRing 3.0.50, in the library that parses these records. All apply to stored history. We have not checked whether another part of the app changes values again.

| When | The library stores |
|---|---|
| Oxygen is 70% to 94% | A random number from 95 to 98 |
| Heart rate is 111 or more, motion is 59 or less, not a workout | Heart rate divided by 1.4 (from 111), 1.5 (121), 1.7 (131), 1.9 (150), 2.2 (170) or 2.3 (190) |
| Heart rate is under 80 in a workout | A random number from 80 to 90 |
| Heart rate is 1 to 49 while worn and not charging | 50 |
| Worn, and every single-beat rate in the record is 190 or more | Not worn |
| A sleep period other than a nap has no oxygen reading | A random number from 95 to 99, kept if the same period is worked out again |
| A sleep period other than a nap has no breathing rate | Average heart rate divided by 4 |

open-ring applies none of these. It marks the records that the first five would affect.
