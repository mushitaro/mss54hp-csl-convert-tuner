# The dongle's wire format

Protocol version **1**. Two implementations: `firmware/lib/dongle_core/dongle_core.c` and
`src/lib/dme-link/bleDongle.ts` with `webBleTransport.ts`. `npm run verify:ble-transport` runs them
against each other.

The dongle is a pipe for whole K-line frames. It does not know DS2: addresses, checksums, retries,
timeouts and the login all stay in TUNER, where the cables' code already has them. It never sends
anything to the car on its own, and it never repeats anything.

## GATT

| | UUID | Properties |
|---|---|---|
| Service | `85d10000-f759-4003-9a3b-e64849f4d2a4` | advertised, so a chooser can filter on it |
| Write | `85d10001-…` | write **with response**, encrypted |
| Notify | `85d10002-…` | notify |
| Info | `85d10003-…` | read, encrypted |

iOS remembers the attribute table of a bonded device. Changing the characteristics means a new service
UUID, not only a new protocol version.

**Order of a connection:** connect, find the service and its characteristics, read Info (this is what
makes the phone ask to pair), subscribe to Notify, send `LINE`, wait for `LINE_OK`.

**Info**, 7 bytes: `[protocol][fw major][fw minor][fw patch][ATT MTU u16 LE][largest frame]`. One write
or notification carries MTU − 3 bytes, 20 before an MTU has been agreed.

## Phone to dongle

The first byte of each write is the operation.

| Op | Bytes | Meaning |
|---|---|---|
| `LINE` | `01 [epoch] [baud u32 LE]` | Set the rate, purge, begin `epoch`. Answered by `LINE_OK` or `REJECT` |
| `PURGE` | `02 [epoch]` | Forget everything received so far, begin `epoch`. Not answered |
| `FRAME` | `10 [total] [bytes…]` | The start of a frame of `total` bytes |
| `FRAME_MORE` | `11 [offset] [bytes…]` | The next piece, starting at `offset` |

A frame reaches the K-line only when all of it has arrived. A link lost in the middle of a frame puts
nothing on the line, and the rest of that frame is refused on the next connection.

Rates: 9600 and 38400, always 8E1. 125000 is refused with reason 4. The L9637D is specified up to 50 kHz,
and 125000 baud toggles at up to 62.5 kHz.

## Dongle to phone

Every notification is `[type] [epoch] [seq] [body…]`.

| Type | Body | Meaning |
|---|---|---|
| `RX` `81` | bytes | What the K-line carried, **the echo of our own frame included** |
| `LINE_ERROR` `82` | bits | 1 break, 2 framing, 4 parity, 8 overrun |
| `LINE_OK` `83` | baud u32 LE | The rate now set |
| `REJECT` `84` | reason | The last write was not carried out |

Reasons: 1 malformed, 2 a piece missing or out of order, 3 the previous frame is still being sent,
4 rate not supported, 5 unknown operation.

**Epoch.** A purge on a cable is instant; here, bytes from before it may still be in the air. So each
purge starts a new epoch (1 to 255, then 1 again) and the phone drops notifications that carry any
other. The dongle starts a connection at epoch 0, which the phone never uses.

**Seq** counts from 0 in each epoch and wraps at 255. A gap means bytes were lost, and the phone reports
a read error rather than a shorter response. When the dongle's queue is full it drops the packet but
still spends its number, for the same reason.

## When the link ends

The dongle drops an unfinished frame and its queue, and puts the line back to 9600. The K-line goes
quiet, and the DME sees what it sees when a cable is pulled.
