# Using the tuner: the workflows, and on a phone

*Moved out of README.md on 2026-12-14, when the README took the TSUNAGI///M shape; the sentences are as they were there.*

## Overview

This application integrates the various tuning processes for the E46 M3 CSL Conversion currently shared in the community into a single, streamlined workflow.

The method is based on [the methodology Pavlo published on NA M3 Forums](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability).

First of all, I would like to express my gratitude to everyone who contributes daily to the research and publication of the CSL CONVERT tuning methodology.

### Integrated Processes

The tool automates and combines the following steps:

1. **Disabling MAP & LTFT compensation** (replacing TunerPro steps)
2. **RO (Relative Opening) Correction** (replacing AQ_REL to AQ_REL_ALPHA_N Logfile Converter)
3. **Lambda Value Aggregation** (replacing MegaLogViewer)
4. **Tuning VE Calculation** (replacing "VE Tuning With Lambda Integrators" spreadsheet)
5. **VE Comparison vs. Stock CSL**
6. **VE Table Editing** (replacing TunerPro steps)
7. **Re-enabling MAP & LTFT compensation** (replacing TunerPro steps)
8. **Checksum correction** (replacing external checksum tools)
9. **Direct DME communication** — read, live logging, and flashing over a K+DCAN cable (replacing separate reader/flasher tools)
10. **DME adaptation reset** — clears the learned lambda and knock trims before a re-tune, so the next log is captured from a known baseline instead of one still shaped by the previous map. VANOS adaptation is read and shown but deliberately **not** cleared: clearing it makes the DME re-learn cam phase, and cam phase moves filling — the quantity the log exists to measure
11. **SHAPE** — the tuned table seen as a surface rather than as cells, and a repair for the cells
    the drive never visited. A road log cannot fill 480 cells evenly, so the gaps are interpolated
    from their measured neighbours and written as a *mode* on the ALPHA-N write rather than as a
    table of its own — it cannot reach the flash unless the measured write it modifies is armed
    first. It stays locked until the map has converged, because projecting a surface onto a map
    that is still moving makes the drive's noise look smooth, monotone and deliberate, which is a
    worse artefact than the bumps it removes
12. **Flash counter** — reads how many programming cycles the DME has left and can reset the counter, so a tool built around repeated flashes stops running into an invisible ceiling; includes a read-only inspection of the DME's identity records (VIN / AIF)

(The tool is completely free.)

## Two ways to use it

### A. File workflow — no cable required

Upload your **Partial BIN** and **TESTO LOG CSV**, then download the tuned BIN.
Checksums are corrected automatically. Works in any Chromium browser.

If the car already had **WOT TH** or **K HOLD** on (or off) when the log was recorded, set the switch
that way *before* you load the CSV: the log is read by the switches as they stand at that moment. Moving
a switch afterwards changes only the next BIN.

### B. Direct DME workflow — K+DCAN cable

Talks to the DME directly, so no separate reader/logger/flasher is needed:

```
CONNECTION → READ → [RESET ADAPT] → START TUNE → STOP ─┬→ START TUNE (another run, same session)
                                                       └→ arm ALPHA-N → WRITE ─→ (ignition off 10s) → done
                                                                      ├→ Download Tuned (verify in TunerPro first)
                                                                      └→ Re-tune        (discard)
```

- **CONNECTION** — connects and shows VIN / AIF / software number / **flash counter**
- **READ** — reads the partial BIN straight out of the DME
- **RESET ADAPT** — available any time START TUNE is. Shows the DME's current learned adaptation
  values, then lets you clear them so the next log is captured from a known baseline rather than one
  still carrying over trims the previous map produced. This is the natural step right after a
  post-write reconnect, before starting the next tune. See
  [Technical Specifications](#technical-specifications--limitations) for exactly what is and isn't
  cleared.
- **START TUNE** — live-logs from the DME and updates the VE calculation in real time. There is no
  poll interval: requests are sent back-to-back, so the sample rate *is* the round-trip time. It is
  measured rather than assumed and shown live as **HZ** next to the sample count, and the run's mean
  rate is stored with the session and listed beside its point count.
- **STOP** — ends logging. The ring offers **START TUNE** again, so a session can keep several runs.
  `ALPHA-N` under WRITE loads OFF: arm it when the map is ready, and the ring turns to **WRITE** and
  **Download Tuned** appears, to inspect the result before committing
- **WRITE** — flashes the tuned BIN (checksum corrected, then verified — QUICK or FULL, see Safety).
  Each session knows the BIN in its car — the bytes of its last real flash, or its BASE if it never
  wrote — and WRITE is offered only when the BIN it would send differs from that one, byte for byte.
  Switching a patch OFF counts as a change; switching nothing does not. A write that carries a derived
  table closes the session; a patch-only write leaves it open. To continue, **NEXT** (in a session's
  Actions) starts a new session whose BASE is the BIN in the car, with its switches and filter
  settings carried over.

### What the next write contains

`WRITE` is not one thing any more. `PATCH` and `WRITE` flank the hub and `RESTORE` sits in the
corner beneath them; each opens a menu of rows, and underneath each word is a summary of whatever
that group currently contributes — so **"what will the next write contain" is answerable without
opening anything**.

- **WRITE** — the derived tables: `ALPHA-N` (the measured map, with `SHAPE` as a mode on it) and
  `WARMUP`. Each row states what it would write and, where it cannot, why.
- **PATCH** — the logic switches the ECU is left holding: MAP compensation, the LTFT window, the
  tank vent (two bytes: `K_TE_TVTE_GA = 0` shuts the purge valve, and `K_TE_TMOT = 0xFF` keeps the
  tank-vent state machine out of purge, so the purge adaptation TEA — a correction on the injection
  time that no log carries — stays 1.000 instead of hiding up to 21 % of the low-load lambda error),
  the WOT threshold, and **K HOLD** — the `rf_korr` gate floor raised out of reach so the
  DME applies 1.000 everywhere, which keeps the VE log clear of the exhaust-temperature enrichment
  and the lambda ramp that follows each step of it. K HOLD arms with PATCH and can be turned off on
  its own (for the DRREL and full-load VE runs); FINALIZE switches the patches off and the WRITE that
  follows puts the stock floor back. In a VANOS session PATCH also arms **DS2 VMAX**: the DME refuses
  every actuator command above `K_DS2_VMAX` (20 km/h as delivered), and the road test sends one; it is
  back to 20 km/h once PATCH is off and written. These change
  what the DME *does*, not what a table says.
- **RESTORE** — putting a table back to the bytes the binary was loaded with. One row per table,
  each named in the ECU's own vocabulary, and locked against the write of the same table: whichever
  ran last would win, and a restore a tune can overwrite is not a restore.

A row that cannot act is disabled with its reason on it rather than hidden, and the central ring
will not offer WRITE at all when nothing is armed — an empty write is not an action, and offering
one is how a flash comes back byte-identical.

### If a log is interrupted

A run used to live only in memory until you pressed SAVE, so anything that reloaded the page took
the whole drive with it. Samples are now written to the browser every **5 seconds** while logging,
which is the most a crash can cost.

If the page goes away mid-run — a reload, a browser crash, the machine sleeping — the next time you
open the app it offers the run back, together with the BASE it was captured against (the samples
alone cannot rebuild a tune). The offer is kept until the session is saved or you decline it, so a
run that has *stopped* but not been saved is protected too — that window, while you are reading the
result and deciding, is exactly where a run is easiest to lose. Declining discards it.

Confirmed on a real vehicle: a deliberate reload mid-log, then recovered.

On a head unit, where the console cold-boots every time the key cycles, the run can come back without
being asked for at all — see [Coming back after the ignition goes off](#coming-back-after-the-ignition-goes-off).

**If the link drops mid-run, the run does not end.** The app reopens the same cable — without the
port picker, since nobody can tap one at speed — logs in again, checks it is still the same DME, and
carries on recording into the same run. Two falling tones mean the link went; two rising tones mean it
is back. The notice line says the same in words. While it is reconnecting the hub still offers STOP and
nothing else: a run that is reconnecting is still a run, so WRITE cannot come up.

- The gap is in the log: the first sample after it carries **Link Gap** (seconds with no samples), and
  that column goes out in the CSV. The 2 s after each gap are left out of the map as `link gap` in the
  census, because their only comparison would be a sample from before it.
- Attempts are spaced 0.5, 1, 2, then 3 s apart. After **60 s** without the link — most likely the
  engine was switched off without STOP — the run ends the way it always has, with one long low tone.
  A **different DME** answering ends it at once.
- Not yet confirmed on a real vehicle. PRACTICE can rehearse it: `simulateLinkDrop()` on the mock link.

### FLASH — how many writes the DME has left

The DME will only accept a limited number of programming cycles: **30 slots per processor**, tracked
in its own boot field. Every WRITE consumes one. Run out and it simply stops accepting programming,
which on a tool built around repeated flashes is a real ceiling — so the count is read at connect and
shown in the header next to VIN / AIF / SW:

```
FLASH 12/30
```

Normally one number, because a flash consumes a slot on both processors together. Both are still read
and compared, and if they ever disagree the field shows `master · slave` instead. It turns amber below
5 free slots. Hover for the per-processor detail.

**Clicking FLASH opens the counter detail**, which offers a read-only inspection of the service blocks
and the reset itself. The reset puts the counter back to `1/30` — the correct result, not an
off-by-one: the first slot stays marked as consumed by design. Read the safety section before using
it; this is the most destructive thing the app can do.

### Getting files back out

Two different things, so they are two different controls:

- **Download Tuned** (on the session bar, above the map) — builds the TUNED bytes **WRITE would send
  right now**, from the current map and the current toggle settings. This is the one to inspect in
  TunerPro before flashing, and the only way to export a tune you have not saved yet.
- **The download icons in the STARTUP session list** — each downloads what that session has
  **stored**: its **BASE** bytes, its **LOG** (as a Testo-format CSV that re-imports cleanly), and its
  **TUNED** bytes. Each sits on the column that names it, so there is no question which file you get.

Tuning sessions (BASE + tuned BIN + the paired log) are stored in the browser and can be reloaded or
compared from the **STARTUP** tab.

### Knowing where you still need to drive

Cells the log actually visited are tinted on the map, in three bands: **some data**, **enough to act
on** (10 samples), and **well covered** (30). The bands are absolute sample counts, not a fraction of
the busiest cell, because the question they answer — *have I gathered enough here yet* — has a fixed
answer per cell. Scaling them to the busiest cell made the whole map fade as one cell filled up, so
the map got darker the longer you drove, which is backwards for spotting the gaps you still have to
cover.

The tint is a threshold for *reading*, not for calculating: a cell with a single sample still produces
a correction. The bands tell you how thin the evidence under that correction is.

### The 3D view

The surface is drawn on the axes' **real values** — 600 RPM sits at 600 and 7900 at 7900, and the
same for load — so distance across the picture is engine speed and load, and the shape of the map is
where its values actually sit relative to one another. The low-load rows are packed close together
because they *are* close together; that crowding is information, not a rendering fault.

It is drawn from an evenly spaced resampling of the map rather than from the 24 × 20 cells directly.
That is a rendering detail with no effect on what is shown — the plotting library interpolates
between cells either way — but choosing the resolution ourselves is what keeps it from building a
366,561-vertex mesh for 480 numbers, which on a head unit froze the screen for over a minute.

### Reading a log

The chart and the row table always show the same slice of the log — one window, both views, one set
of row numbers — so clicking a point on the chart jumps to that row, whatever part of a long log you
are looking at. Logs longer than 2,000 points are shown a window at a time; the slider under the
chart moves it, and the readout beside it says which rows are on screen.

On a trackpad:

| Gesture | Effect |
|---|---|
| two fingers up/down, or pinch | zoom the chart |
| two fingers left/right | move through the log — the window on a long log, the zoomed view on a short one |
| click a point | mark it and jump the row table to it |
| **FIT** | undo the zoom and refit |

Zooming is chart-local, because it changes how magnified the data is rather than which data is
shown; the table has nothing to follow. Scrolling is not, which is why it moves the shared window
instead of just this chart's axis.

## On a phone or a head unit

The whole workflow — read, live tune, write — runs on a phone, and on an Android head unit in the
car. Below 900px the layout is not a shrunken desktop; it is arranged for one hand and short glances.

**One view at a time, chosen from the footer.** `MAP` is the tables, `DASH` is the connection and the
controls, and `GRAPH` appears as its own destination only when the screen is too short to stack the
3D view above the panel — on a tall phone in portrait the two stay together, because there is room
and splitting them would charge a tap for nothing.

**Everything else is behind the ///M button.** Session and vehicle readouts, downloads, the view list
and reload live in a sheet that opens upward from the footer. It is built to be *swept* rather than
aimed: press the button, slide to the entry you want, release. The lists run bottom-up so the first
entry sits nearest your thumb, and Close lands on the exact coordinates the press started on, so a
second tap closes what the first opened without moving your hand.

The controls that decide what gets written to the DME are never in that sheet. They stay on `DASH`,
visible, one tap apart.

**`−` / `＋` resize the map grid**, and they sit **on the grid** — on the statistics band above it
where there is room, and as a pill floating over the bottom-right of the grid where there is not.
They were in the header's far corner, which is the hardest place on a phone to reach and the worst
one for the single control here meant to be used while the car is moving. The setting is remembered
between launches. At the smallest step all 20 RPM columns fit on a head unit screen; at the largest
the numbers are readable at arm's length.

**Install it to the home screen** and it runs without browser chrome, starts with **no network at
all**, and keeps working in a garage with no signal. Because there is no address bar there is also no
pull-to-refresh — deliberately, since a stray downward swipe mid-log would otherwise cost the run —
so the menu carries its own reload. When a newer build exists it turns blue and pulses — in the
sheet's icon strip and, on the desk, in the header, where the glyph is replaced by the word
**UPDATE**. Pressing it actually takes the new build rather than repainting the cached one: the
download starts by itself the moment the update appears, and only the switch-over waits for you,
because swapping the page out mid-drive would take the running log and the DME link with it.

### Coming back after the ignition goes off

On a head unit the console usually cold-boots when the key cycles, which takes the browser with it.
Nothing is lost — sessions and interrupted runs live in the browser's own storage — but you would
normally land back on a first-run screen and have to find your way to where you were.

If the app is launched with **`?resume=1`**, it reopens the interrupted run directly and asks nothing.
That flag is set by the launcher on an Android head unit, which is the only thing that can know the
tuner was in front when the power went; the app supplies the other half, which is knowing *which*
session that means. Launched without the flag, nothing changes — you get the usual offer to restore.
If there is nothing to resume, it simply starts normally, which is the expected case rather than an
error.
