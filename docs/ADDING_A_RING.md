# Adding another ring

Only one ring has been tested: an SR09 on firmware 1.4.4. This page covers what we know about the others and how to add yours.

## Which rings might work

From the code of the aaboRing Android app 3.0.50. None of these except the SR09 has been tried.

| Bluetooth name starts with | Library in the app | Chance of working |
|---|---|---|
| `SR09` | NexRing | Tested |
| `SR23`, `SR23D`, `SR28`, `aaboRing4`, `aaboRing4P` (also `aaboRing Pro`) | CareRing | Basics likely, history unknown |

Both libraries use the same service (`1822`), characteristic (`66FE`), 20-byte frame and checksum. Both also send `05`, `0C`, `0D`, `0F`, `10` and `11`. The CareRing library adds many commands and reply types for activity, sleep, ECG and settings, which we have not worked out. It also does a vendor login on connecting. We don't know if those rings insist on it. If yours does, stop and open an issue.

Byte 18 of the `87` device info reply gives the model:

| Value | Model | Value | Model | Value | Model |
|---|---|---|---|---|---|
| `10` | SR03 | `24` | SR27 | `33` | SR28D |
| `20` | SR09W | `25` | SR02A | `40` | SR26 |
| `21` | SR09N | `30` | SR23 | `41` | SR09NC |
| `22` | SR01A | `31` | SR28 | `60` | SR31 |
| | | `32` | SR28C | `61` | SR31C |

`00` means an older ring. Byte 15 then tells them apart: `00` SR03, `01` SR09 (SR09N if byte 14 is `02`), `02` SR23. The ring we tested sends `00` and `01`.

Other brands sell rings from the same maker, so a ring without the aabo name may work too.

## 1. Identify it

1. Close the official app and turn off Bluetooth on the phone.
2. Look at the ring in a Bluetooth scanner such as nRF Connect. Write down the start of its name and its services. **Don't write to anything**, above all not to `FEF5`.
3. No service `1822` with characteristic `66FE`? It uses another protocol, and this guide won't help. Open an issue with the service list.

## 2. Try it

Run the app, choose **My ring isn't listed**, and pick your ring. Open Ring only sends commands from its read-only list. That was safe on an SR09, but nobody has checked other models, so stop if anything odd happens.

Note which of these work: device info, battery, temperature, live measurement, history. Then compare:

- Size and firmware with the official app
- Heart rate with your pulse, counted for 30 seconds
- Oxygen with a fingertip oximeter, if you have one
- History times with when you wore it. Wrong times usually mean the ring's clock is wrong.

## 3. Report it

Open an issue with the model, firmware, what worked, and the messages for anything that didn't. **Remove personal data first**, as [CONTRIBUTING](../CONTRIBUTING.md#remove-personal-data) explains.

## 4. Add support

| Change | Where |
|---|---|
| Show the ring in the picker | The name filter in [`src/web-bluetooth.ts`](../src/web-bluetooth.ts) |
| Read a new reply type or layout | A parser in [`src/protocol.ts`](../src/protocol.ts) |
| Handle a different order of messages | [`src/client.ts`](../src/client.ts) |
| Prove it | A test in [`test/protocol.test.ts`](../test/protocol.test.ts), with made-up values in the real layout |
| Write it down | [`PROTOCOL.md`](PROTOCOL.md) and the tables on this page |

A new command must be one that only reads. See [the rule on commands](../CONTRIBUTING.md#keep-it-read-only).

If a message differs between models, choose by the reply type or the model byte, not by the Bluetooth name.

## Working out an unknown message

- Check the frame first: 20 bytes, starts with `FE`, last byte is the XOR of the rest.
- Change one thing at a time (ring on or off, charging or not, resting or moving) and see which bytes change.
- `00` and `FF` often mean "no reading".
- Times are Unix seconds, low byte first.
- Label each finding **Seen** or **Read**, and say which model and firmware.

On macOS, a script started from some apps is stopped as soon as it uses Bluetooth, because that app has no Bluetooth permission. Run it from Terminal and allow Bluetooth when asked, or use the browser.
