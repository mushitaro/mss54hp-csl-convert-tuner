# Development (local)

*Moved out of README.md on 2026-12-14, when the README took the TSUNAGI///M shape; the sentences are as they were there.*

This is a [Next.js](https://nextjs.org) project.

```bash
npm run dev
```

Or double-click **`dev.cmd`** (Windows), which does the same and keeps its window open after the
server exits, so whatever it printed on the way out is still readable.

Open [http://localhost:5054](http://localhost:5054) with your browser to see the result. Note that
`localhost:5054` and `127.0.0.1:5054` are different origins to the browser, so each has its own
saved sessions — pick one and stay on it.

The DME features need a real K+DCAN cable and a secure context; `localhost` counts as secure, so
`npm run dev` is enough for hardware testing.

Testing the Android path against a dev server is the one case where that is not enough: a phone
reaching your machine at `http://192.168.x.x:5054` is **not** a secure context, so both
`navigator.usb` and `navigator.serial` are simply undefined there and the app will report that it
cannot reach a DME. Use `adb reverse tcp:5054 tcp:5054` so the phone sees it as its own `localhost`,
or test against the deployed HTTPS site. Adding `?transport=webusb` forces the WebUSB backend on any
platform, which is how the FTDI path can be exercised from a desktop bench rig rather than
first-run in a car (`?transport=webserial` forces the other way, and `?transport=webble` the BLE dongle
in `dongle/`). A **PRACTICE** toggle in the DME panel simulates a DME
so the whole flow (read → live tune → write, plus the flash-counter reset) can be exercised offline
without a cable. The simulated DME keeps state, so a reset stays reset across re-reads the way a real
one would.

### The ACW build's gate and SYNC, locally

On the `preview` branch (which carries `functions/`, `migrations/` and `wrangler.jsonc`), the gate
and the SYNC API run under the Pages emulator, with no Cloudflare account and no m3:

```bash
npm run db:migrate:local
npm run build:preview && npx wrangler pages dev --port 8788
```

Put the two values it needs in `.dev.vars` (git-ignored — never commit it):

```
M3_CLIENT_SECRET=<any random value, 32 characters or more>
GATE_DEV_ACCOUNT=<any UUID>
```

`GATE_DEV_ACCOUNT` makes the gate treat that id as signed in, and is ignored on any host that is not
`localhost` or `127.0.0.1` (so is `GATE_DEV_M3`, which points the gate at a local m3 instead).
Restart with a different UUID to see the store as another account sees it. The gate is open
(`GATE_MODE` in `wrangler.jsonc`), so without `GATE_DEV_ACCOUNT` the app opens as it does for anyone
who has not signed in: SYNC asks for a sign-in and nothing is sent. `npm run gate:verify`
checks that the gate is the canonical copy from tsunagi-m3, and `npm run check:public-tree` that
nothing tracked is something a public repository must not hold; `npm run hooks:install` runs the
latter before every commit.

### The calibration definitions, and the build without them

CALIBRATION reads 2,529 parameters: names, addresses, scalings and descriptions, from
`public/data/calibration-*.json`.

| Build | Definitions |
|---|---|
| `npm run build`, the production site (`deploy.yml` runs it on `main`) | none |
| `npm run build:external`, the same under the ACW name; not served yet | none |
| `npm run build:preview`, the ACW build being served, and `npm run dev` | carried |

A build with none asks for them on its first screen, and `src/lib/material/load.ts` looks on the
device, in this order:

1. **The account's own copy.** `/api/definitions` answers only the accounts named in the Pages secret
   `OWN_DEVICE_ACCOUNTS` (ids separated by commas); every other account gets a 404. A `build:preview` build
   signed in to a named account stores what it carries, and each of that account's devices keeps the
   result in IndexedDB, so it opens with no signal and nobody presses anything.
2. **The file the person set**, the only one of the two in production. The screen links to the author's
   file and takes the downloaded XDF. The app does not fetch it, and does not send it anywhere. Only v3.6 opens: a
   different edition may put a different meaning at the same address.

The table comes from `migrations/0010_definitions.sql`. An XDF has the parameters but not the
functions, RAM variables and links between them, so those stay empty for a set file.

The code names an item and asks `src/lib/material/addresses.ts` where it is and how its numbers read;
it writes no address and no scaling. The item list (`src/lib/ecu-items/catalog/`) holds our own words,
and `reads:` where we read an item differently from the definitions, with the reason beside it. `build:preview`
answers from `includedAddresses.ts`, generated from the catalog (`npm run
gen:addresses` after naming a new item). `npm run build` leaves that file out, and `DefinitionsGate`
holds the app until the device has the definitions, because reading, writing and PRACTICE all need
them. `npm run verify:addresses` fails on an address written in the source; `npm run build` runs
the same check on what it exports.
`scripts/check-distribution.mjs` then looks through every file of that export for any name, address,
equation or description of the whole definition. CI runs both on every pull request
(`.github/workflows/verify.yml`).

`npm run verify:material` covers the file with a made-up XDF, and `MATERIAL_XDF=<the file>` adds the
comparison of the real one with the catalog. `npm run verify:own-definitions` covers the account's copy
and the devices. A release is a copy of the development tree, so `npm run verify:release-scope` fails
if `npm run build` would carry the definitions again.

`/api/definitions/handoff` gives the same account's copy to `matrix-tsunagi` on the owner's computer.
The person signs in and presses one link; the code goes to 127.0.0.1 and is worth nothing without
the verifier the program kept. `npm run verify:handoff` covers who is refused.

### What one person's devices keep alike

For the accounts in `OWN_DEVICE_ACCOUNTS`, `src/lib/own-devices` also carries what the app keeps in a
browser: the VANOS tables to go back to, the results of the parked test, the first road run and the
part-load measurements, runs left out, and the DMEs on which QUICK verification has been proven. It
runs when signed in, when the page comes to the front, and within 30 seconds of a change; never while
the DME is being logged, read or written. Items are merged against what both sides last agreed on; if
both changed the same one, a rule per kind picks one and the other stays under `tuner.kept.aside.v1`.
The store is one row per account (`migrations/0011_kept.sql`), and a device that merged from an older
version is refused and merges again. `npm run verify:kept` covers it.

Nobody else's browser sends any of this. Opening it to every account means changing the privacy
policy and the first-run notice first.
