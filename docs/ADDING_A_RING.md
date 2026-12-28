# Adding another ring

Only one ring has been fully tested: an SR09 on firmware 1.4.4. A boAt Smart Ring Active is partly tested: see [its protocol](COLMI.md). This page covers what we know about the others and how to add yours.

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

Rings that share the Colmi R02's protocol may need only a new entry in `src/rings/colmi/index.ts`. Those have service `6E40FFF0`.

Other brands sell rings from the same maker, so a ring without the aabo name may work too.

## 1. Identify it

1. Close the official app and turn off Bluetooth on the phone.
2. Look at the ring in a Bluetooth scanner such as nRF Connect. Write down the start of its name and its services. **Don't write to anything**, above all not to `FEF5`.
3. No service `1822` with characteristic `66FE`? It uses another protocol, so steps 2 and 3 don't apply. If you write code, go to [A different protocol](#a-different-protocol). If not, open an issue with the service list.

## 2. Try it

Run the app, choose **My ring isn't listed**, and pick your ring. open-ring only sends commands from its read-only list to an unlisted ring, and never erases its history. That was safe on an SR09, but nobody has checked other models, so stop if anything odd happens. If the ring doesn't answer something, the app says so and stays connected. The app says that the ring is untested, and saves its readings as `nexring-unlisted`.

Note which of these work: device info, battery, temperature, live measurement, history. Then compare:

- Size and firmware with the official app
- Heart rate with your pulse, counted for 30 seconds
- Oxygen with a fingertip oximeter, if you have one
- History times with when you wore it. Wrong times usually mean the ring's clock is wrong.

## 3. Report it

Open an issue with the model, firmware, what worked, and the messages for anything that didn't. **Remove personal data first**, as [CONTRIBUTING](../CONTRIBUTING.md#remove-personal-data) explains.

## 4. Add support

Each ring is one entry in a list, and each protocol is one folder. You shouldn't need to change the page, storage or connection code.

```
src/
  core/       shared: Bluetooth, message order, timeouts, message guard
  rings/
    types.ts  what a ring must provide
    index.ts  the list of rings
    nexring/  one protocol: definitions, client, parsers
    colmi/    another protocol, used by boAt
```

### Same protocol as the SR09

If your ring worked in step 2, add an entry to [`src/rings/nexring/index.ts`](../src/rings/nexring/index.ts):

```ts
export const sr28: RingDefinition = {
  ...family,
  id: 'sr28',                // saved with every reading, so it can never change
  label: 'aaboRing 4 (SR28)',
  tested: true,              // only if you compared its readings on a real ring
  names: ['SR28'],           // how its Bluetooth name starts; also covers SR28C and SR28D
};
```

Then add it to the list in [`src/rings/index.ts`](../src/rings/index.ts). It now appears in the picker.

Leave out `officialApp` unless you know what the maker's app does to that model's readings. The SR09 entry doesn't apply to newer rings.

If some messages differ, handle them in the parsers in [`protocol.ts`](../src/rings/nexring/protocol.ts). Choose by the reply type or the model byte, not by the Bluetooth name.

### A different protocol

1. Make a folder, such as `src/rings/yourring/`.
2. Describe the messages with a `Codec`: how to split them, how to tell a damaged one, and how to spot a refusal.
3. Write a client that implements `Ring` from [`types.ts`](../src/rings/types.ts). Use [`Session`](../src/core/session.ts) for sending and waiting. Leave out what the ring can't do, and the app hides those buttons. If the ring doesn't send an address, return null for it, or leave out `deviceInfo`.
4. Write `isReadOnly()`. It should compare against the exact messages that are allowed, not list the ones that aren't.
5. Export a `RingDefinition` and add it to the list.

[`test/toy-ring.ts`](../test/toy-ring.ts) is a complete example in about 20 lines.

### Test it

Put tests in `test/rings/`, with made-up values in the ring's real layout. `FakeRing` in [`test/fake-ring.ts`](../test/fake-ring.ts) plays the part of the ring: give it the reply to each command and, if the command isn't in byte 1, a function that finds it. [`registry.test.ts`](../test/rings/registry.test.ts) checks every ring in the list for you: unique ids and names, and refusing unknown messages.

Then record what you found: message formats in [`PROTOCOL.md`](PROTOCOL.md) or a new page beside it, and the tables on this page.

## Working out an unknown message

- For this protocol, check the frame first: 20 bytes, starts with `FE`, last byte is the XOR of the rest.
- Change one thing at a time (ring on or off, charging or not, resting or moving) and see which bytes change.
- `00` and `FF` often mean "no reading".
- Times are Unix seconds, low byte first.
- Label each finding **Seen** or **Read**, and say which model and firmware.

On macOS, a script started from some apps is stopped as soon as it uses Bluetooth, because that app has no Bluetooth permission. Run it from Terminal and allow Bluetooth when asked, or use the browser.
