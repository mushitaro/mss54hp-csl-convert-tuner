/**
 * The exchanges that follow the reference Mss54Ds2Tool step by step: the login, one memory read, what
 * a write's answer must say, and the prepare / erase / finalize commands. Its table indexes and its
 * programming timeouts are here too.
 *
 * Each takes the exchange as an argument. Retrying, resynchronising, timing and the question whether a
 * telegram may be sent at all belong to the link (`src/lib/dme-link`), which is this project's own.
 */
import { DmeLinkError } from '@/lib/dme-link/types';
import {
    Ds2Control, Ds2ProgrammingControl, type Ds2Frame,
    buildKeyPayload, buildReadMemoryPayload, buildSeedRequestPayload, buildWriteMemoryPayload,
    calculateLoginKey, describeVerifyByte, frameToBytes, isAlreadyUnlockedResponse, isPositiveResponse,
    isSeedResponse, parseWriteResult,
} from './ds2';

/** One request and its answer. Without a timeout the link's own default applies. */
export type Exchange = (control: number, payload: Uint8Array, timeoutMs?: number) => Promise<Ds2Frame>;

// DS2 system-address-table pointer indices (Ds2KnownSystemAddressLengths / IdentifyService)
//
// MAX_TELEGRAM (21) is the DME's own statement of the largest DS2 telegram it will accept. The
// reference tool has a decoder for it ("{value[0]} byte max DS2 telegram length") and BMW's SGBD has
// a job named BLOCKLAENGE_MAX, but the reference NEVER CALLS ITS OWN DECODER — it logs the pointer
// address and stops. So the 122-byte chunk everyone uses has never been checked against the number
// the ECU publishes. Treat what we read as an upper bound to probe toward, not as permission: nobody
// has confirmed this interpretation on a car, which is exactly why we are reading it.
export const SYSTEM_ADDRESS_INDEX = { DIF: 15, ZIF_BACKUP: 16, BRIF: 18, ZIF: 19, AIF: 20, MAX_TELEGRAM: 21 } as const;
export const ZIF_LENGTH = 78;

// Flash write responses can take much longer than reads (the DME programs cells before replying);
// the reference uses 15s at 9600 baud (ProgrammingWriteSupport.GetProgrammingWriteTimeout).
export const WRITE_RESPONSE_TIMEOUT_MS = 15000;
export const ERASE_TIMEOUT_MS = 65000;
// The first write into the service block wakes something slow in the DME: the reference allows the
// master prepare marker 30 s where every other data write gets 15 (ClearFlashCounterExecutor).
// Applied to both processors here — a timeout that is too generous only delays a failure.
export const PREP_MARKER_TIMEOUT_MS = 30000;

export async function loginToDme(exchange: Exchange, accessLevel: number): Promise<void> {
    const seedFrame = await exchange(Ds2Control.REQUEST_LOGIN_SEED, buildSeedRequestPayload(accessLevel));
    if (isAlreadyUnlockedResponse(seedFrame)) return;
    if (!isSeedResponse(seedFrame)) throw new DmeLinkError('Unexpected login seed response from DME');

    const key = calculateLoginKey(accessLevel, frameToBytes(seedFrame));
    const keyFrame = await exchange(Ds2Control.SEND_LOGIN_KEY, buildKeyPayload(key));
    if (!isPositiveResponse(keyFrame)) throw new DmeLinkError('DME rejected the login key');
}

export async function readMemoryTelegram(exchange: Exchange, segment: number, address: number, count: number): Promise<Uint8Array> {
    const frame = await exchange(Ds2Control.READ_MEMORY, buildReadMemoryPayload(segment, address, count));
    if (!isPositiveResponse(frame)) throw new DmeLinkError(`Memory read at 0x${address.toString(16)} rejected by DME`);
    if (frame.payload.length !== count) {
        throw new DmeLinkError(`Memory read at 0x${address.toString(16)} returned ${frame.payload.length} bytes, expected ${count}`);
    }
    return frame.payload;
}

/** Throws unless the DME says it wrote exactly `length` bytes at `address` and they verified. */
export function assertWriteAccepted(frame: Ds2Frame, address: number, length: number): void {
    if (!isPositiveResponse(frame)) throw new DmeLinkError(`Memory write at 0x${address.toString(16)} rejected by DME`);
    const result = parseWriteResult(frame);
    if (!result) throw new DmeLinkError(`Memory write at 0x${address.toString(16)} returned no verify data`);
    if (result.segment !== Ds2ProgrammingControl.WriteSegment) {
        throw new DmeLinkError(`Memory write at 0x${address.toString(16)} returned segment 0x${result.segment.toString(16)}, expected 0x02`);
    }
    if (result.nextAddress24 !== address + length) {
        throw new DmeLinkError(`Memory write at 0x${address.toString(16)} returned next address 0x${result.nextAddress24.toString(16)}, expected 0x${(address + length).toString(16)}`);
    }
    if (result.writtenCount !== length) {
        throw new DmeLinkError(`Memory write at 0x${address.toString(16)} wrote ${result.writtenCount} bytes, expected ${length} — ${describeVerifyByte(result.verifyByte)}`);
    }
    if (result.verifyByte !== 1) {
        throw new DmeLinkError(`Memory write at 0x${address.toString(16)} failed: ${describeVerifyByte(result.verifyByte)}`);
    }
}

/**
 * Sends a programming control command (prepare/erase/finalize) — a WriteMemory with an empty
 * body at a control segment/address. Validates the verify byte when required (1 = OK,
 * 8 = "data programming session active" is also accepted for control commands). An empty
 * response payload is a legitimate positive acknowledgement.
 */
export async function sendProgrammingControlTelegram(
    exchange: Exchange, segment: number, address: number, timeoutMs: number, requireProgrammingOk: boolean,
): Promise<void> {
    const frame = await exchange(
        Ds2Control.WRITE_MEMORY,
        buildWriteMemoryPayload(segment, address, new Uint8Array(0)),
        timeoutMs,
    );
    if (!isPositiveResponse(frame)) throw new DmeLinkError(`Programming control (segment 0x${segment.toString(16)}) rejected by DME`);
    const result = parseWriteResult(frame);
    if (result) {
        if (result.segment !== segment) {
            throw new DmeLinkError(`Programming control returned segment 0x${result.segment.toString(16)}, expected 0x${segment.toString(16)}`);
        }
        if (requireProgrammingOk && result.verifyByte !== 1 && result.verifyByte !== 8) {
            throw new DmeLinkError(`Programming control (segment 0x${segment.toString(16)}) failed: ${describeVerifyByte(result.verifyByte)}`);
        }
    }
}
