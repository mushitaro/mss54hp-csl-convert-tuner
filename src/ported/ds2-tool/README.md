# Ported from karter16's MSS54 DS2 Tool

The files in this folder are ports of **karter16**'s
[MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public), reworked in TypeScript for this app.

- **Credit:** karter16.
- **Terms:** this folder is not covered by the MIT licence at the root of this repository. The tool's own
  terms are in [its repository](https://github.com/karter16/MSS54-DS2-Tool-Public/blob/main/License.md).
  To use these files in a project of your own, ask karter16.

Everything the app adds of its own stays outside: which cable is used, how it waits, retries and recovers,
what may be sent, and the screens. Code that comes from the tool goes in here, with its credit.

| File | What it holds |
|---|---|
| `ds2.ts` | Frame and checksum, control bytes, login key, memory layout, baud switch, adaptation masks |
| `telegramSequences.ts` | Login, one memory read, the check of a write's answer, prepare / erase / finalize, their timeouts |
| `identity.ts` | System address table, AIF, ZIF, DME variant |
| `flashCounter.ts` | Flash counter layout, prepare marker, the image a reset writes |
| `blockDecoder.ts` | Field formats of the data blocks |
| `liveValueBlocks.ts` | Live value offsets and scalings |
| `adaptationBlocks.ts` | Adaptation offsets and scalings |
| `dmeDataChecksum.ts` | Where the data checksums are and what they cover |

## Mixed files outside this folder

These are this project's own code with a step or a value that follows the tool, too interwoven to cut out
without changing how the link behaves. Where they follow it, a comment says so. The credit and the terms
above apply to those parts.

| File | What follows the tool |
|---|---|
| `src/lib/dme-link/webSerialDmeLink.ts` | Order of erase, write and verify; service block restore; counter reset; which pointers identify the DME; some retry counts |
| `src/lib/dme-link/serviceBlockReport.ts` | Where the records are |
| `src/lib/dme-link/fastEntry.ts` | The refusals before the service block is erased |
| `src/lib/dme-link/byteTransport.ts` | The shape of the calls a cable offers |
| `src/lib/dme-link/webSerialTransport.ts` | The control lines and the buffer size |
| `src/lib/dme-link/webUsbFtdiTransport.ts` | A baud change on the open handle |
| `src/lib/dme-link/types.ts` | Types that carry the ported fields |
| `src/lib/dme-link/ramMap.ts` | Agreement with its memory table, for some addresses |
| `src/lib/field-registry/registry.ts` | The format of a live value's key |
| `src/components/AdaptationResetDialog.tsx` | How a number is rounded for display |

`npm run verify:ported` fails when a file here has no row or no credit, when a name defined here is defined
again outside, and when a file outside says it follows the tool without a row in the second table.
