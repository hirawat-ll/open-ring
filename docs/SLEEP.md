# Sleep analysis plan

Status: a plan. Nothing here is built, and no number below has been tested on a real ring.

open-ring can probably estimate **when someone rested or slept**. It can't honestly show sleep stages or exact time asleep.

## What the ring gives us

One record about every five minutes ([protocol](PROTOCOL.md#history-records)). It has no sleep record: the maker's software also works sleep out from this history.

| In the data | Limits |
|---|---|
| Motion | Unit unknown. It could be a sum, a peak or a snapshot. |
| Heart rate | Can be missing. We don't know if it is an average. |
| Worn, charging | Used to reject records. Not yet checked with the ring on a table. |
| HRV and breathing, or oxygen | Never both in one record. The oxygen layout is Read, not Seen. |
| Skin temperature, step total | Supporting facts only |

## What to show

- Estimated rest or sleep: start, end and length. Say that it can include lying awake.
- For that period: lowest and middle heart rate, middle HRV, breathing and skin temperature, lowest oxygen. Each is a value the ring sent, shown with how many readings there were.
- How many minutes are missing, or "Not enough data" with the reason.

## What not to show

- **Light, deep or REM sleep.** Published ring staging used 50 Hz motion and 125 Hz pulse data, in 30-second steps ([study](https://www.mdpi.com/1424-8220/21/13/4302)). We found no study that stages five-minute records.
- **Awakenings, efficiency or time to fall asleep.** Six wrist devices, with far more data, caught only 29 to 52% of time awake ([study](https://academic.oup.com/sleepadvances/article/6/2/zpaf021/8090472)).
- **A sleep score, apnea risk or signs of illness.** Consumer sleep technology is not for diagnosis ([AASM](https://aasm.org/clinical-resources/consumer-sleep-technology/)).

## Method

Find long still stretches, then check that heart rate was low. The stillness rule comes from [MASDA](https://www.biorxiv.org/content/10.1101/2021.01.28.428574v1.full), made for wrist activity counts. The heart rate cutoff is borrowed from [this paper](https://www.ebi.ac.uk/europepmc/webservices/rest/PMC9106748/fullTextXML), but our rule around it is different. Neither method's accuracy carries over.

| Setting | First guess |
|---|---|
| `BIN` | 10 minutes |
| `WINDOW`, and the least usable data in it | 24 hours, 16 hours |
| `MOTION_SHARE` | 0.15 of the window's average motion |
| `STEP_LIMIT` | 20 steps in a bin |
| `BRIDGE_MOVING`, `BRIDGE_MISSING` | up to 2 bins, up to 5 bins |
| `MIN_RUN` | 3 bins |
| `HEART_QUANTILE` | 0.325 of the window's readings |
| `HEART_SHARE` | half of the bins need a heart rate |
| `GROUP_GAP` | 60 minutes |
| `MAIN_MIN` | 3 hours |

For each ring separately, in this order:

1. **Clean.** Sort by time. Leave out charging, unworn and future records.
2. **Bin.** Use fixed 10-minute bins of Unix time, with average motion and the middle heart rate in each. A bin with no usable record is *missing*. Averages are used only here and never shown.
3. **Compare.** Use the 24 hours centred on the bin, moved inward at the ends of the data. If they hold under 16 hours of data, or motion hardly varies, the bin is *unknown*.
4. **Mark still bins.** Motion is under `MOTION_SHARE` of the window's average, and steps rose by no more than `STEP_LIMIT`. Compare each step total with the ring's previous one. If it is lower, the counter restarted, so count the new total.
5. **Bridge** short movement and short gaps between still bins. Bridged gaps are reported as missing minutes.
6. **Make runs.** Drop those under `MIN_RUN`.
7. **Check heart rate on each run, before joining any.** Trim both ends while heart rate is above the cutoff. If too few bins have a heart rate, the result is "not enough data", never sleep. A long run that stays above the cutoff is "unsure", because fever, alcohol or late exercise raise it.
8. **Group** runs that passed and are under `GROUP_GAP` apart. The group with the most still time, if it is at least `MAIN_MIN`, is the main sleep.
9. **Edges.** If missing data, unknown bins or the end of the data touch a period, that edge is "unknown" and no length is shown.

The order matters. In a trial on invented data, joining before checking heart rate turned a sofa evening into three extra hours of sleep.

## Known limits

- **Lying still awake** with a low heart rate looks like sleep. MASDA correctly spotted only about a third of awake time in its lab comparison.
- **Wearing the ring only at night** gives no result, because the method needs about 16 hours of data around it. The first version is for all-day wear (decided 23 December 2026). Say so when there is no result.
- **Last night** may end where the data ends, since people often connect on waking. Show "end unknown" and update it after the next copy.
- **Naps** are often missed. Leave them out of the first version.
- **Travel and a wrong ring clock** shift every time. Records have no time zone, and open-ring can't set the clock.

## Days, clock changes and rings

- Find periods on one continuous timeline, then give each to the local day of its **last usable record**. The app can only open days that have records.
- Measure length in Unix time. Use `startOfDay()` and `nextDay()` for days.
- Never mix two rings. If their periods overlap, show the one with more usable records.

## What changes in the project

| File | Change |
|---|---|
| `src/sleep.ts` (new) | The settings, result type and `findSleep(records, now)`. No page code or storage. |
| `test/sleep.test.ts` (new) | See below |
| `src/main.ts`, `app/index.html`, `src/style.css` | A "Sleep (estimate)" card, worked out when readings change |
| `src/charts.ts` | Shade the period on the day's time strip, with matching text for screen readers |
| `src/trends.ts` | Later: nights as bars from start to end. This needs a new kind of row, because today's rows show one number a day. |
| `scripts/check-sleep.mjs` (new) | Compares an export with a diary |
| `AGENTS.md` | Rule 2 says never to estimate. Allow estimates that are labelled, kept apart from readings, and never stored or exported. |

The result says which it is: `estimate`, `unsure`, `none` or `not-enough-data` with a reason. It also holds the ring, start, end, unknown edges, missing minutes and counts.

Storage, accounts and exports stay as they are. Clearing the ring doesn't affect this, because sleep is worked out from saved readings.

## Tests

With invented records only:

- a clear night, a night across midnight, one ending exactly at midnight, and both clock changes
- a restless night with movement every 30 minutes
- a sofa evening 40 and 80 minutes before bed
- gaps of 10, 20, 50 and 70 minutes, and a missing day on either side
- data that ends during sleep, and 10 minutes after it
- a ring on a table, a night with raised heart rate, and missing heart rate
- a workout day, a quiet day, and motion that never changes
- a step counter restart, unsorted records and two rings at once

These prove that the code follows the rules, not that it finds sleep.

## Checking it on a person

1. **Learn what motion means.** Wear the ring for an hour still, an hour sitting and a walk, then leave it on a table for two hours. Also wear it for one night. Continue only if at least 90% of sleeping bins count as still and at least 80% of sitting bins don't.
2. **Keep a diary for 14 days:** in bed, asleep, awake, up, ring off, and evenings on the sofa. Fill it in before looking at any estimate.
3. **Compare on your own computer.** Download the full data and run the script on it and the diary. Both files stay outside the repo, and nothing is sent anywhere.
4. **Tune only `MOTION_SHARE` and `HEART_QUANTILE`,** on the first week. Judge on the second.
5. **Report** the average and worst error for start and end, missed nights, false periods and nights with no answer. It must also beat simply guessing the first week's usual times.

One diary shows that it works for one person, not for everyone.

## Steps

1. Do the motion check, then **decide whether to go on**.
2. Build `src/sleep.ts`, its tests and the script. Show nothing in the app yet.
3. Compare with the diary and tune.
4. Add the card, marked as an estimate, with how many people it was checked on.
5. Add nights to the trends.

## Decisions needed

1. Will someone keep the 14-day diary?
2. How large an error is acceptable? We suggest 45 minutes on average for start and end.
3. Should the card wait until step 3 passes? We suggest yes.

Long papers were read in part. Check any figure against its source before using it in the app or a guide.
