# MSS54HP CSL CONVERT /// TUNER

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
English | [日本語](README.ja.md)
<!-- END:readme-switch -->

<!-- readme: reviewed 3.0.0 -->

Tunes a CSL-converted BMW E46 M3's MSS54HP DME (software 0401) from your own drive logs, in the
browser: open a partial BIN and a TESTO LOG CSV and download the tuned BIN with its checksums
corrected, or connect a K+DCAN cable and read, log and write the DME directly. A TSUNAGI///M tool in
the MAPPING category.

## Use it

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- Production build: <https://mss54hp-csl-convert-tuner.tsunagi.app/>
- ACW build (AGENTS Co-WORKS): <https://mss54hp-csl-convert-tuner-preview.pages.dev/>
- Anyone can use it, free of charge, without signing in.
<!-- END:readme-open -->

- Runs on: a PC (Chrome, Edge or Opera, Web Serial) or Android (Chrome with a USB OTG adapter,
  WebUSB, genuine FTDI cables only), a head unit included. The file workflow runs in any Chromium
  browser.
- On an iPhone: the ACW build only, in the Bluefy browser, through a [BLE dongle you build
  yourself](dongle/README.md). It reads and logs; writing over BLE is locked. The dongle has not been
  proven on a car.
- Needs: a K+DCAN cable, ignition on and engine stopped, for the DME — or only a partial BIN and a
  Testo log. The production build also needs the definition file, once per device (below).
- No car at hand: the **PRACTICE** switch in the DME panel simulates a DME, so the whole path (read,
  live tune, write, the flash-counter reset) runs without a cable.
- Dialogs follow your browser's language, Japanese or English; control names stay as they are.
- The ACW build carries the next version with the experimental tabs open to everyone. It asks you to
  agree to the disclaimer, and says what it would send, before it opens.

### Set the definition file (production build)

Reading and writing the DME's data takes the CSL 0401 definition file, **XDF v3.6**, by karter16. The
production build does not include it and opens on a screen that asks for it:

1. Open [the file on GitHub](https://github.com/karter16/CSL_0401_Binary_Disassembly_Notes/blob/master/XDF/CSL_0401_Karter16_v3_6_publish.xdf)
   and save it with **Download raw file** (the ↓ icon; on a phone, **⋯** and then **Download**).
2. Choose the saved file with **CHOOSE .XDF**.

It is asked once per device and browser. The file is read on the device, kept there, and sent nowhere;
after that the app works offline. Only v3.6 is accepted, because the addresses of any other edition have
not been checked against what this app writes. PRACTICE needs the file too. Your sessions, edits, logs
and settings stay where they are. Clearing the browser's data for this site removes the file along with
them, and the app asks for it again.

## With your AI

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **Matrix connector**: your own AI works together with the ACW build you have open. For people who have bought MOROMI on [MESH](https://m3.tsunagi.app/en/mesh). How to add it: [INSTALL](https://github.com/mushitaro/matrix-tsunagi/blob/main/INSTALL.md).
- **Free MCP server (MAPPING)**: your AI reads the files you give it and computes from them, on your own computer, with no sign-in: `npx -y matrix-tsunagi mcp mapping`
- About MOROMI: [MESH](https://m3.tsunagi.app/en/mesh)
<!-- END:readme-ai -->

- **ASSISTANT** (ACW, the ACW switch in the header, off until you turn it on on that
  device): your AI asks the tab open on your PC or head unit what is happening — the link, the run,
  a moment of the log ("torque just dropped — why?") — can start a log, stop one after you confirm,
  and change the view. It cannot connect to, write to or flash the car; there is no tool for it.
- The free server runs this repository's own calculations: `npx matrix-tsunagi mapping ve --bin
  my.bin --log drive.csv --out tuned.bin` gives the VE correction and a tuned BIN byte for byte the
  app's DOWNLOAD TUNED.

## What it can do

Anyone, in both builds, without a sign-in:

- **Tune VE from a log**: MAP and LTFT compensation off, RO correction, lambda aggregation, the VE
  correction, the comparison with stock CSL, the table edit, compensation back on, checksums
  corrected (CRC-16/ARC). The steps the community did in TunerPro, a log converter, MegaLogViewer
  and a spreadsheet, in one place.
- **Talk to the DME** over a K+DCAN cable: read (checked against the DME's own checksums), live log
  in several runs per session, write with QUICK or FULL verification.
- **Reset the adaptations** that a re-tune needs cleared (lambda and knock; VANOS is shown and left).
- **SHAPE** the converged table as a surface and fill the cells the drive never visited.
- **Read the flash counter**, reset it, and inspect the service blocks read-only.
- **Use it on a phone or a head unit**, one view at a time, swept from the ///M button.

In the ACW build, also to everyone: the experimental tabs RF KORR, IDLE, LLS, INERTIA,
CALIBRATION (named maps and their logic, with editing) and OBSERVE.

Press ACW to work with your own AI (ASSISTANT). There are two ways, and the AI can do the same in both.
Without signing in it is free, and the sessions you stop or save while connected are public: anyone can
read them under PUBLIC SESSIONS on STARTUP. With MOROMI, signed in, they are yours alone.

With MOROMI, signed in: ASSISTANT with sessions of your own; SYNC of sessions to your account, to open on another device; a
record of each read, write and log, filed so a failure in a car can be looked into; and in
CALIBRATION, the decompiled code of BMW's program, which is not ours to give to everyone.

The workflows step by step, and the phone layout: [docs/workflows.md](docs/workflows.md).

## Safety

- Writes to the car: the DME's data area (the tuned 64 KB partial), and, on the flash-counter reset,
  the service block. Adaptation reset clears learned lambda and knock values.
- Cannot be undone: a write that is cut off can leave the DME unusable until it is written again; a
  counter reset cut off loses the VIN and programming records unless the saved block is written back
  (**Recover**). Keep power steady, the engine stopped, the tab open.
- Use it at your own risk; the app asks you to agree to that before it opens, in both builds, signed
  in or not. PRACTICE simulates the DME, not the link: the same code talks to it.
- A person grants a new device, writes and flashes, on the screen. The AI does not.

Before you flash: [docs/safety.md](docs/safety.md).

## How it works

- `src/app/page.tsx`: the shell and the tuning flow (over 6,000 lines; not a model for new code).
- `src/lib/dme-link/`: DS2 over Web Serial, WebUSB (FTDI) and the BLE dongle, read, write, the flash
  counter, the live-value blocks. Ports of karter16's MSS54 DS2 Tool say so at the top of each file.
- `dongle/`: the BLE dongle's schematic, parts, firmware and [build guide](dongle/README.md).
- `src/lib/ecu-items/`: the items this app names; `src/lib/material/`: where their addresses and
  scalings come from, the 0401 XDF.
- `src/lib/log-engine/`: the log, its runs, and the gates a sample must pass.
- `src/lib/features.ts`: which tab is in which build. Production and ACW are one compiled bundle; the
  variant is a meta tag `scripts/brand-preview.mjs` writes.
- `src/lib/session-sync/`: the ACW build's notice, SYNC and records. `ownerApi.ts` is the one way to
  the owner's API: nothing leaves without the gate saying signed in.
- `src/lib/open/`: the free link. `publicSession.ts` copies, by name, what may be public; `openApi.ts`
  is its one door, shut until the owner agrees on that tab. `functions/api/open/` stores it.
- `functions/`: the gate (tsunagi-m3's copy, byte for byte; open to everyone, owner only with the
  right), the SYNC and records API, and `calibration-decomp.json` kept to signed-in owners.

Longer: [implementation notes](docs/implementation-notes.md), [specifications and limits](docs/technical-specifications.md),
[the ECU logic](docs/ecu-logic/), [environments](docs/release-environments.md).

## Development

```bash
npm ci
npm run dev                # http://localhost:5054; dev.cmd on Windows
npm run lint
npm run verify:acw-open    # one of the verify:* checks in scripts/verify-*.mjs
```

There is no test framework: `scripts/verify-*.mjs` are the checks, one `verify:*` script each. The
ACW build's gate and SYNC run locally under the Pages emulator: [docs/development.md](docs/development.md).

Not in this repository's public branches: the decompiler's C of the 0401 program
(`public/data/calibration-decomp.json`), text derived from BMW's firmware. `scripts/release-scope.mjs`
keeps it off `main` and `preview`; without it CALIBRATION shows the names, not the code.

## Release

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| Environment | Address | What it is |
|---|---|---|
| production | <https://mss54hp-csl-convert-tuner.tsunagi.app/> | The last release |
| staging | <https://mss54hp-csl-convert-tuner-staging.pages.dev/> | The release candidate |
| ACW | <https://mss54hp-csl-convert-tuner-preview.pages.dev/> | The development branch |

Releases follow TSUNAGI///M's `tsunagi-m-release`.
<!-- END:readme-release -->

`npm run publish:preview` publishes the ACW source to the `preview` branch; `npm run ship -- -m "..."`
builds staging and the release; `git push origin main` releases. Not pushed is a rehearsal.

## Privacy

The production build keeps everything on your device: BINs, logs and sessions are stored locally and
sent nowhere. The ACW build sends nothing unless you are signed in with the right — not a session,
not a record, not later — with one exception: if you choose to connect your AI without signing in and
agree to publishing, the sessions you stop or save while connected are public. The VIN, the file read
from the DME, your own words, dates and places are never among it
([what is published](https://m3.tsunagi.app/en/privacy-policy#open-sessions)). The build says what it sends, and why, in its first-run dialog before it sends
any of it. Signed in, SYNC sends your saved sessions when you press it, and a record of each read,
write and log is filed. [Privacy policy](https://m3.tsunagi.app/en/privacy-policy#tuner) (the
production build) and its [ACW section](https://m3.tsunagi.app/en/privacy-policy#preview).

## License and credits

MIT, see [LICENSE](LICENSE). Third-party notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

This tool is built on work that others published first. Each entry below names that work, and what
in this application rests on it.

**[Pavlo](https://nam3forum.com/forums/member/1552-pavlo)** — who published the method in the first
place, in [the thread this application automates](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability).
Everything below is what made automating it possible; this is the thing being automated. Without the
starting point there would have been nothing to build.

**[karter16](https://nam3forum.com/forums/member/9797-karter16)** — the source this tool owes the
most to. Three distinct bodies of work, all of them published freely:

- **[MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public)** — the reference
  implementation of the DS2 protocol against this DME. The ports are in one folder,
  [`src/ported/ds2-tool`](src/ported/ds2-tool/README.md), with their credit and terms, and that page lists
  the files outside it that follow the tool in part. Chiefly: `src/ported/ds2-tool/ds2.ts` (frame format, control
  bytes, programming segments, baud-switch payloads, adaptation masks),
  `src/ported/ds2-tool/flashCounter.ts` (the boot-field layout, the `K16.` prep marker, the 30-per-
  processor limit), `src/lib/dme-link/webSerialDmeLink.ts` (the erase → write → verify sequence, the
  seed/key login, the service-block restore), `src/lib/dme-link/serviceBlockReport.ts`, and
  `src/ported/ds2-tool/liveValueBlocks.ts`. Where this app diverges, the reason is written in a comment
  next to the divergence rather than left silent.
- **`CSL_0401_Karter16_v3_6_publish.xdf`** — the TunerPro definition. Every calibration address and
  scaling this app uses comes from it. The production build does not include it: you
  [set the file yourself](#set-the-definition-file-production-build), once per device.
- **The 0401 disassembly** ([notes thread](https://nam3forum.com/forums/forum/special-interests/coding-tuning/287069-csl-0401-program-binary-disassembly-notes),
  [repo](https://github.com/karter16/CSL_0401_Binary_Disassembly_Notes)) — the Ghidra output and the
  named RAM symbols behind everything in `docs/ecu-logic/` — the exhaust-temperature correction
  path, the filling regulator, the idle controller and the FRA adaptation defect — as is the rule
  that λ = 1 must not be chased in the region that correction covers.

**[Bry5on](https://nam3forum.com/forums/member/5503-bry5on)** — validation on their own car, and the
publication of what it taught, warning included: flattening `KF_RF_KORR_DRREL` and driving it, the
control group for the FRA adaptation defect, the CAN logging work and the knock-frame decoding. It
is evidence a disassembly cannot give, and the safe-side defaults in this application rest on
reports of that kind.

**[terra](https://nam3forum.com/forums/member/1465-terra)** — the original CSL-conversion partial,
and the early fixes the community built upon it. The BASE this application reads and writes descends
from them.

**The NA M3 Forums CSL-conversion thread** —
[thread 242281](https://nam3forum.com/forums/forum/special-interests/coding-tuning/242281-a-quick-and-easy-way-to-street-tune-your-csl-conversion-for-drivability),
where the methodology grew. Years of reports and corrections are stacked on top of Pavlo's first
post, and much of what this application defaults to rests on them.

**BMW / Bosch Funktionsrahmen** — the 39 function-specification documents that make the disassembly
readable. Quoted by section number in `docs/ecu-logic/90-sources.md`.

A per-claim map of which statement rests on which source is kept in
[`docs/ecu-logic/90-sources.md`](docs/ecu-logic/90-sources.md), which distinguishes what was
*reported by the community* from what was *derived here and remains unverified*.

*Integrated by tsunagi — this tool is part of the TSUNAGI community. The research continues, and
the people who carry it are listed, at [MESH](https://m3.tsunagi.app/en/mesh).*
