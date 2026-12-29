# Technical specifications and limitations

*Moved out of README.md on 2026-12-14, when the README took the TSUNAGI///M shape; the sentences are as they were there.*

## Technical Specifications & Limitations

- **Supported BINs**: Only **0401 partial BINs** (65536 bytes — slave data block followed by master data block).
- **CSV Formats**: Supports semicolon-delimited (Testo output) and comma-separated (Spreadsheet output).
- **Headers**: CSV Header names must match Testo output EXACTLY.
- **Accuracy**: Calculations have been verified against manual tools at the cell level and confirmed to match perfectly.
- **Checksums**: **Now implemented.** CRC-16/ARC is recalculated automatically before every BIN download and every DME write — you do **not** need to correct checksums with external tools. The algorithm was verified byte-for-byte against a known-good stock partial BIN.
- **Every read is checked against the DME's own checksums.** The ECU stores checksums for its data blocks, and between them they cover the whole 64 KB. Each read is verified against those before the bytes are used, so a partial or corrupted read is caught at the point it happens rather than discovered later in a tune built on top of it. This is what makes a read *byte-exact* rather than merely complete.
- **Flashing**: **Now implemented**, using the BMW DS2 protocol over a K+DCAN (FTDI) cable, and verified on a real vehicle. Each written chunk is validated against the DME's programming verify byte, and the result is then confirmed either by the DME's own encoding checksum (QUICK) or by that plus a byte-for-byte read-back of the whole region (FULL) before the write is reported successful.
- **Adaptation reset**: Clears the DME's learned lambda trim (2 factors + 2 offsets) and knock adaptation (6 cylinders) — 10 values, decoded and displayed before and after the clear. VANOS adaptation (intake/exhaust) is decoded and shown alongside them but is **not** cleared, on karter16's advice ([thread 242281 #161](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability?p=363888#post363888)): nothing in this tuning process affects it, and forcing a re-learn moves cam phase, which moves filling. A separate VANOS-only clear exists for the max-power cam sweep, which does need it. This is a **scoped** clear (DS2 service 0x43, mask 0x07), not a diagnostic tool's full "Clear All": VANOS, throttle/pedal/EGAS, SMG clutch, detected-equipment and crank-wheel adaptations are left untouched, since the CSL's SMG-II clutch adaptation would otherwise need a full re-adaptation procedure to recover. Both the DS2 frame bytes and the field layout were verified against a decompiled reference tool. A snapshot of the values immediately before and after the clear is saved with the session. Not yet cross-checked against a real DME's actual post-clear values (only that the clear command and read-back path are correct) — verify the results look sane before relying on them.
- **Flash counter**: Read at connect from the DME's boot field — a run of 2-byte markers, 30 slots per processor, decoded with the same scan the reference tool uses. Resetting it erases and rewrites the 8 KB service block on **both** processors (the block also carrying the AIF, ZIF and VIN records), then reads all 16 KB back and compares byte-for-byte. The pre-erase block is stored in a separate browser database first, and the reset aborts if that fails. Three guards refuse to start: engine not stopped, a boot field still mid-programming, or a block found already erased by an earlier interrupted attempt — that last one matters because an erased block reads as a healthy `0/30 available` on the counter alone, so a naive retry would write the hole back and verify it. An interrupted reset is recovered by writing the saved block back (**Recover**, offered in place of a retry). A cleared counter reads `1/30`, not `0/30`: `0x0000` is the "consumed, keep looking" sentinel the scan walks over. **Confirmed on a real vehicle** (2026-07-28): the counter reads and the reset completes. A read-only inspection of both service blocks is also available and is the right first step on any DME with an unclear history.
- **When the link fails**: an echo mismatch is classified by **bit direction** rather than reported as
  a wall of hex. A K-line is open-collector, so a device physically cannot turn a 0 into a 1 — if
  every changed bit went 1→0, something pulled the line down during our own transmission (cable,
  connector, ground, adapter) and retrying cannot help. The dialog says so and shows a physical
  checklist instead of "check the connection and retry"; when the bytes instead parse as a stale
  reply read in the wrong place, that is a desync and a retry is the right advice. This does not make
  the link more reliable — it stops an afternoon going into retries that cannot succeed. Observed on
  a real vehicle with the engine *stopped*, which rules out ignition EMI as the sole cause; see
  [§12 of the implementation notes](docs/implementation-notes.md).
- **Speed**: everything runs at 9600 baud unless a faster rate can be reached **from inside a
  programming session**, which is the only state the DME accepts a rate switch in — and a
  programming session is opened by an **erase**. That one fact decides where each speed-up can exist
  and how dangerous it is.
  - **READ — `FAST ON`: ~123 s → 15–30 s.** A read erases nothing, so it makes a programming session
    of its own: it erases the Free Identifiers sector, restores it immediately, verifies the restore
    **byte for byte**, and only then asks for 125000. The switch is therefore attempted with the
    sector already back and already proven back, so a refused or silent switch costs the speed and
    nothing else. The bytes written back are re-read live seconds before the erase; the stored
    backup supplies addresses only, so a stale map can only preserve too much.
    **The first read on a DME takes that backup itself** — 16 KB, read-only, ~31 s — and is still
    faster end to end (~45–60 s) than a plain 9600 read. Every read after it is the 15–30 s alone.
    It also means a DME that has been read once has a recovery image without anyone having had to
    remember to make one.
    If the DME loses power or the cable comes out during those seconds, the vehicle information stays
    erased until it is restored from the copy this browser saved just before the erase (see the recovery
    steps in [safety.md](safety.md)); the app says so. Cancel Read takes effect once the sector is back.
  - **WRITE — `BOOST`: write telegrams ~68 s → ~17 s.** A write already erases, so the session is
    there for free. A write telegram measures **150 ms of request, 32 ms of DME programming, 11 ms
    of response** — 78 % wire, which is the part a rate can recover; the 32 ms of flash programming
    cannot be. Unlike FAST READ this switch is sent **with the data area erased**, so it is armed
    deliberately, resets to 9600 on every connect, and falls back to 9600 before a single write
    telegram if the DME accepts the switch and then goes quiet.
  - **FLASH COUNTER RESET — its own `BOOST`**, on that reset's confirmation. See the flash-counter
    section for why it is a separate switch rather than the same one.
  - **`QUICK VERIFY` is not a wire rate at all** — it removes a whole ~123 s read-back. See Safety.
  - **All three switches are Android-only.** They need a transport that can change baud on the
    already-open handle, because the switch is sent after the erase, where closing and reopening a
    port is the one thing that cannot be recovered from. That is the WebUSB FTDI path. On desktop
    Web Serial everything runs at 9600 and the controls that would offer otherwise are either not
    rendered or shown disabled with the reason on them.
  - **The read-rate selector is gone**, because the question it existed to ask has been answered.
    38400 is closed: the switch is accepted, the wire genuinely runs at 38400 (36.0–36.8 ms measured
    against a theoretical 36.1), and every attempt died inside the first 17 of 538 chunks over
    eleven attempts, with the ECU silent rather than corrupt. 125000 is unreachable from a plain
    read. The 9600 baseline is **122.9 s** for 64 KB, measured twice, identically.
    An earlier note here said 9600 was ~40 s slower than the wire accounted for and that 38400
    doubled the DME's turnaround. Both were the same artefact: the ECU warms up, so the head of a
    read shows ~110 ms of turnaround against ~40 ms once settled, and 38400 never survived long
    enough to reach the settled region it was being compared against.
  - Every read still reports its own elapsed time, throughput and **the rate it actually ran at** —
    a refused switch falls back silently, and without both numbers "refused" and "didn't help" look
    identical.
- **Browser compatibility**:
  - *File workflow*: any Chromium browser (Chrome / Edge / Opera).
  - *Direct DME workflow, desktop*: **Chrome / Edge / Opera** — it requires the Web Serial API, which Safari does not support and Firefox does not support out of the box.
  - *Direct DME workflow, Android*: **Chrome, with a USB OTG adapter.** Note that Chrome for Android does expose the Web Serial API, but only for Bluetooth serial-port emulation: a USB K+DCAN cable is invisible to it, so the app talks to the cable through WebUSB and the FTDI vendor protocol instead. Genuine FTDI chips only (FT232AM/BM/R); CH340 and other clone cables are not supported on Android.
  - *Android status*: **read, live log and write are all proven on the car.** A full 64 KB read took **126.5 s at 518 B/s**, against ~123 s / 530 B/s on desktop — 2.8% slower, so the transport costs essentially nothing. The image verified against **both of the ECU's own stored data checksums**, which together cover the whole 64 KB, so the read is byte-exact rather than merely plausible. The erase → write → verify cycle completed from a head unit on **2026-08-09**, which was the last path in this app carrying no hardware evidence. Still untested on Android specifically: break recovery, the receive-flush polarity, backgrounding endurance across a long write, and 38400 — none of them on the path that has now run. There is a bench page at **`/usb-check`** for those; it needs a bare FT232R breakout with TX and RX jumpered together, since a K+DCAN cable cannot self-echo on a desk (its K-line pull-up comes from the car).
  - *Direct DME workflow, iPhone*: **the ACW build in Bluefy, through the self-built BLE dongle** (`dongle/README.md`). WebKit has neither Web Serial nor WebUSB, and only Bluefy adds Web Bluetooth. Read and live log only: erasing, writing and cam commands are refused over BLE. **Not tried on hardware.**
  - *Writing from a phone*: proven on Android, and it asks for more care than the desktop path. A write runs 4+ minutes, and if the screen switches off or you switch apps the connection can drop mid-write. The app holds a screen wake lock while writing and warns you before starting, but Android does not let a web page guarantee any of this. If a write does fail it always restarts from the erase, so re-running it is safe.
- **Live logging — the lambda trim proves itself, every eighth sample.** The short-term trim is read
  from four bytes of RAM rather than from a measurement block, which is what lets it be sampled at
  the log's own rate. An address that is right in a disassembly and wrong on this particular
  calibration would otherwise produce a whole drive of plausible, wrong trim — so the claim "these
  four bytes are `la_f_regler`" is not taken on trust: every eighth sample carries block 19's own
  copy of the same channel at the same instant, and the two are compared for the length of the
  drive rather than once at the start. A run whose gate does not hold says so instead of producing
  a map. RPM, relative opening and coolant temperature are confirmed against Testo logs as before.

## Important Note on Development

This application was developed **entirely with LLM assistance** (initially Gemini; the checksum, DME
communication and flashing features were added later with Claude). There has been **no manual code
review by a human**.

As a result, there may be unexpected bugs or redundant "spaghetti" code in some places. I have left
some of the redundant code as-is to preserve logic integrity.

**Disclaimer:** Use this tool at your own risk. The author assumes no responsibility for any damage
to your ECU, engine, or vehicle. This is especially important now that the tool can write to the DME
directly — please read the safety section above.
