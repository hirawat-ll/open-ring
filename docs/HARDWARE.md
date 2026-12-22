# Ring hardware

What we know about the aaboRing Plus, and how we know it. Nobody has opened a ring for this project, so there are no chip part numbers.

- **Seen**: observed over Bluetooth on one ring
- **Read**: found in the code of the aaboRing Android app 3.0.50
- **Claimed**: from [aabo's product page](https://aabo.in/products/smart-ring), not checked

## The ring we tested

| | | Source |
|---|---|---|
| Sold as | aaboRing Plus | Claimed |
| Bluetooth name | `SR09_` and the last four digits of its address | Seen |
| Model family | SR09, from the maker the app's code calls Linktop ("NexRing" library) | Read |
| Firmware | 1.4.4 | Seen |
| Size and colour | 10, black (colour `0`) | Seen, colour name Read |
| Charging type | `1`, wireless | Seen, meaning Read |
| Generation | 1 | Seen |
| Features reported | Workouts yes, ECG no | Seen, meaning Read |
| Battery when full | 4195 mV at 100% | Seen |
| Bluetooth chip | Probably Dialog (now Renesas): the ring offers Dialog's `FEF5` update service | Inferred |
| Case | Titanium, IP68, 50 metres | Claimed |
| Battery life | 7 days, plus four refills from the case | Claimed |

## Sensors

| Sensor | Evidence |
|---|---|
| Optical heart rate and oxygen | Live readings seen. The library names green, red and infrared lights (Read). |
| Skin temperature | Readings seen, in steps of 0.1 °C |
| Movement | Motion and step counts seen in history. aabo says it is an accelerometer. |
| ECG | Not on this ring. The library supports it for models that report it. |

Heart rate variability and breathing rate arrive as finished numbers. We don't know how the ring works them out.

## Bluetooth services

| Service | Characteristics | Use |
|---|---|---|
| `1822` | `66FE`: read, write, notify | Everything in [the protocol notes](PROTOCOL.md) |
| `FEF5` | Nine, for firmware updates | **Never write to these.** A bad update could leave the ring unusable. |

No pairing is needed, and the message size (MTU) was 247 bytes on macOS.

**Security:** the ring gave its serial number and health history to our computer without pairing or a login. Anyone nearby may be able to do the same while the ring is not connected to a phone. We also saw no login on the live readings.

## Limits seen

- It accepts one connection at a time. If the phone has it, nothing else sees it.
- Range is short. At about -87 dBm the ring showed up in a scan but we could not connect. Keep it next to the computer.
- It stores one history record every five minutes. We don't know how many it can hold.
