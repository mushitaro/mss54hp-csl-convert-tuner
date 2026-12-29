# Safety: writing, the flash counter, the service info

*Moved out of README.md on 2026-12-14, when the README took the TSUNAGI///M shape; the sentences are as they were there.*

## ⚠️ Safety — please read before flashing

This tool can **erase and write your DME**. Flashing an ECU always carries risk.

- **The engine must be stopped.** Ignition ON, engine OFF. (The DME itself also refuses to program
  unless RPM and vehicle speed are zero.)
- **Keep power stable** during the write. A battery charger/maintainer is recommended.
- **Never disconnect the cable or cut power while writing.** The write cannot be cancelled once the
  erase has started — interrupting it can leave the DME in an unusable state.
- **Do not close or reload the tab while writing, resetting, or logging.** The app asks the browser
  to confirm before you leave during those operations. Read that as a speed bump, not a lock: it is
  the only mechanism a web page has, you can always confirm and leave anyway, the wording is the
  browser's and cannot be changed, and it does not appear at all for a killed process, an OS
  shutdown or a power cut. It also releases itself if an operation ever hangs, so a stuck state
  cannot trap the tab.
- A write takes **about 2½ minutes** at 9600 baud with the default QUICK verification, or **about
  4½ minutes** with FULL, which adds a byte-for-byte read-back of all 65536 bytes (measured at
  122.9 s). With **BOOST** armed on the Android path the write telegrams fall from ~68 s to roughly
  17 s, and the verification stays at the boosted rate too. The progress display shows the current
  stage (Erasing / Writing / Verifying). **This is normal — do not interrupt it.**
- **VERIFY: QUICK or FULL.** Every chunk's programming verify byte is checked either way; the mode
  chooses what happens after the last chunk.
  - **QUICK** asks the DME for its own encoding checksum (DS2 `0x0A`) — one exchange, ~50 ms. Its
    authority is the CRC-16/ARC values the ECU stores in its own flash, which cover 65528 of the
    pair's 65536 bytes. It cannot tell you *where* a mismatch is.
  - **FULL** does that *and* reads all 65536 bytes back and compares them. It is the only check that
    can name an offset.
  - The selector **opens on FULL for any DME it has not seen the two agree on**, so the first write
    to a given car takes the stronger proof. After that it opens on QUICK.
  - Which mode ran is recorded in the session's flash history and stated in the completion message —
    it never just says "verified".
- After a successful write, **turn the ignition OFF, wait 10 seconds, then back ON** so the DME
  reinitialises with the new data. The app prompts you for this.
- Use **Download Tuned** before writing if you want to inspect the exact bytes in TunerPro first — the
  downloaded file is byte-for-byte identical to what gets flashed.

### Resetting the flash counter — additional risk

The counter lives in flash and flash cannot be rewritten without an erase, so the reset erases and
rewrites the whole block it sits in — the same block that holds the VIN and the programming history.
On success those records are byte-for-byte unchanged. If power is lost part-way, they are gone.

- Takes about **1.5–2 minutes**. The same power rules as a WRITE apply, and they matter more here.
- A **BOOST** tick on the reset's own confirmation writes the 16 KB at 125000 instead of 9600, about
  four times faster. It is a **separate** switch from the write path's, on purpose: if this one fails
  the block that is erased is the service block, and its 16 KB were saved seconds earlier, so the
  recovery is the restore below. The data write has no such copy, and a tick made on the recoverable
  path must not still be armed on the other one.
- The block is **saved inside the browser before anything is erased**, and the reset refuses to start
  if that save fails. No file is produced — writing to the DME and exporting a file stay separate
  actions in this app.
- The reset also refuses if the AIF records are not present in what it just read, since a rewrite
  could only carry forward what it found.
- **If it is interrupted, do not run the reset again.** Leave the ignition on, leave the cable in,
  **do not close the browser**, and click **FLASH** again — a **Recover** action appears that writes
  the saved block back. Only a backup from the *same* DME is offered while its VIN can be read.
- **If the VIN itself is lost**, there is nothing left to match by, so the same dialog lists the
  backups kept in this browser with their date, write count and how far each one agrees with the bytes
  still in the DME. Nothing is preselected: you pick one and type the last 7 characters of the VIN from
  the registration or the car. A backup of another car is refused, and until the information is
  confirmed or restored the app refuses to write to the DME.

### Read the service info first — read-only

The FLASH dialog has a **read-only** inspection that dumps both service blocks and reports what is
actually in them: the addresses the DME itself reports for AIF/ZIF/DIF/BRIF, whether each block is
erased, the flash counter's raw bytes, and the parsed AIF slots with their VIN and software number.
It erases and writes nothing, and the 16 KB can be saved to a file.

This is the honest first step on any DME whose history is unclear — including the fairly common CSL
conversion case of a failed tune having wiped the AIF. It answers, from the DME's own pointers rather
than from assumption, whether the identity records are present and which processor holds them.
