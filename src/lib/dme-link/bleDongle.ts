import { DmeLinkError } from './types';

/**
 * The dongle's wire format, as this app speaks it. Written down in `dongle/PROTOCOL.md`; the other
 * end is `dongle/firmware/lib/dongle_core/dongle_core.c`, and `verify:ble-transport` runs the two
 * against each other rather than trusting that these constants were copied right.
 *
 * Pure — no Bluetooth in it.
 */
export const DONGLE_PROTOCOL = 1;

export const DONGLE_SERVICE = '85d10000-f759-4003-9a3b-e64849f4d2a4';
/** Phone → dongle, write with response. */
export const DONGLE_WRITE = '85d10001-f759-4003-9a3b-e64849f4d2a4';
/** Dongle → phone, notify. */
export const DONGLE_NOTIFY = '85d10002-f759-4003-9a3b-e64849f4d2a4';
/** Read once per connection. Encrypted, so reading it is what makes the phone ask to pair. */
export const DONGLE_INFO = '85d10003-f759-4003-9a3b-e64849f4d2a4';

const OP_LINE = 0x01;
const OP_PURGE = 0x02;
const OP_FRAME = 0x10;
const OP_FRAME_MORE = 0x11;

const EV_RX = 0x81;
const EV_LINE_ERROR = 0x82;
const EV_LINE_OK = 0x83;
const EV_REJECT = 0x84;

/** The rates the dongle's K-line driver is specified for. 125000 is outside the L9637D's 50 kHz. */
export const DONGLE_BAUDS: readonly number[] = [9600, 38400];

/** ATT spends three bytes of its MTU on every write and notification. */
const ATT_OVERHEAD = 3;
/** The payload every BLE link carries, before an MTU has been agreed. */
export const SMALLEST_WRITE = 20;
/** No browser documents a larger safe write for a peripheral that did not ask for one, and a whole
 *  DS2 flash telegram (131 bytes) already fits. */
const LARGEST_WRITE = 180;

export interface DongleInfo {
    protocol: number;
    firmware: string;
    /** How many bytes one GATT write may carry on this connection. */
    writeSize: number;
}

export function parseInfo(v: Uint8Array): DongleInfo {
    if (v.length < 7) throw new DmeLinkError(`The dongle's information is ${v.length} byte(s), expected 7`);
    const mtu = v[4] | (v[5] << 8);
    return {
        protocol: v[0],
        firmware: `${v[1]}.${v[2]}.${v[3]}`,
        writeSize: Math.max(SMALLEST_WRITE, Math.min(LARGEST_WRITE, mtu - ATT_OVERHEAD)),
    };
}

export function encodeLine(epoch: number, baud: number): Uint8Array {
    return Uint8Array.of(OP_LINE, epoch, baud & 0xFF, (baud >>> 8) & 0xFF, (baud >>> 16) & 0xFF, baud >>> 24);
}

export function encodePurge(epoch: number): Uint8Array {
    return Uint8Array.of(OP_PURGE, epoch);
}

/**
 * One DS2 frame as the GATT writes that carry it. The dongle puts nothing on the K-line until it
 * holds the whole frame, so how many pieces it came in cannot be seen from the car.
 */
export function encodeFrame(frame: Uint8Array, writeSize: number): Uint8Array[] {
    if (frame.length < 1 || frame.length > 255) {
        throw new DmeLinkError(`A K-line frame of ${frame.length} byte(s) cannot be sent (1..255)`);
    }
    const room = writeSize - 2;
    const writes: Uint8Array[] = [];
    for (let at = 0; at < frame.length; at += room) {
        const part = frame.subarray(at, at + room);
        const write = new Uint8Array(2 + part.length);
        write[0] = at === 0 ? OP_FRAME : OP_FRAME_MORE;
        write[1] = at === 0 ? frame.length : at;
        write.set(part, 2);
        writes.push(write);
    }
    return writes;
}

export type DongleEvent =
    | { kind: 'rx'; epoch: number; seq: number; bytes: Uint8Array }
    | { kind: 'lineError'; epoch: number; seq: number; bits: number }
    | { kind: 'lineOk'; epoch: number; seq: number; baud: number }
    | { kind: 'reject'; epoch: number; seq: number; reason: string };

const REJECT_REASONS: Readonly<Record<number, string>> = {
    1: 'malformed write',
    2: 'a piece of the frame is missing or out of order',
    3: 'the previous frame is still being sent',
    4: 'the K-line driver is not specified for that baud rate',
    5: 'unknown operation',
};

/** Null for anything that is not one of ours — a later firmware may say things this app does not know. */
export function parseEvent(v: Uint8Array): DongleEvent | null {
    if (v.length < 3) return null;
    const [type, epoch, seq] = v;
    const body = v.subarray(3);
    switch (type) {
        case EV_RX: return { kind: 'rx', epoch, seq, bytes: body };
        case EV_LINE_ERROR: return body.length < 1 ? null : { kind: 'lineError', epoch, seq, bits: body[0] };
        case EV_LINE_OK: return body.length < 4 ? null
            : { kind: 'lineOk', epoch, seq, baud: (body[0] | (body[1] << 8) | (body[2] << 16) | (body[3] << 24)) >>> 0 };
        case EV_REJECT: return body.length < 1 ? null
            : { kind: 'reject', epoch, seq, reason: REJECT_REASONS[body[0]] ?? `reason ${body[0]}` };
        default: return null;
    }
}

/**
 * The line-status bits as the error NAMES the other two backends use. `readExact` prints the name and
 * the triage table in implementation-notes §9 is written against these spellings. A break comes
 * first because it implies the framing garbage that arrives with it.
 */
export function lineErrorName(bits: number): { name: string; message: string } {
    if (bits & 0x01) return { name: 'BreakError', message: 'Break received' };
    if (bits & 0x02) return { name: 'FramingError', message: 'Framing error' };
    if (bits & 0x04) return { name: 'ParityError', message: 'Parity error' };
    return { name: 'BufferOverrunError', message: 'Receive buffer overrun' };
}
