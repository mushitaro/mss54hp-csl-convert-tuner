import type { Frame, FrameStep, Gate, Judgement, OwnSteps, Peer, Steps } from '../mate/index';
import {
    DS2_DEFAULT_ADDRESS, Ds2Control, Ds2Status, Mss54HpDataTuneLayout,
    buildDs2Frame, buildReadMemoryPayload, parseDs2Frame, parseWriteResult, type Ds2Frame,
} from '@/ported/ds2-tool/ds2';
import { ServiceBlockLayout } from '@/ported/ds2-tool/flashCounter';
import {
    STANDARD_MEASUREMENT_BLOCK, OPERATING_MEASUREMENTS_BLOCK, EGAS_MEASUREMENT_BLOCK,
} from '@/ported/ds2-tool/liveValueBlocks';
import { STANDARD_ADAPTATIONS_BLOCK, OBSERVATION_ADAPTATIONS_BLOCK, minPayloadLength } from '@/ported/ds2-tool/adaptationBlocks';

/**
 * What Mate's link has to be told about this DME: how a DS2 telegram begins and ends, which answer
 * belongs to which question, how long to wait and how to ask again. Mate knows none of it, and the
 * telegrams themselves are built and checked by the ported part (src/ported/ds2-tool).
 *
 * A body, here and in the link, is the control or status byte with the payload behind it.
 */

export const RESPONSE_TIMEOUT_MS = 2000;
/** resyncTransport purges (or restarts) the reader and the very next thing that happens is a write.
 *  Every other DS2 tool leaves an inter-message gap; this one had none. Hygiene rather than a cure —
 *  a pre-write pause cannot prevent corruption that happens DURING our own transmission. */
export const RESYNC_SETTLE_MS = 30;
/** Before the first adaptation exchange, wait for the K-line to fall silent so the echo read isn't
 *  racing a prior operation's still-arriving response. One quiet window this long with nothing new
 *  received counts as silent; give up after this many rounds rather than blocking forever. */
export const DRAIN_QUIET_MS = 150;
export const DRAIN_MAX_ROUNDS = 8;
/** A latched break is a different problem from a stale tail and needs a different remedy. Restarting
 *  the reader does not repair a disturbed line: it simply re-latches the same break. These give it real,
 *  escalating silence instead (400 / 800 / 1200 ms). */
export const BREAK_SETTLE_MS = 400;
export const BREAK_RECOVERY_ROUNDS = 3;
/** The pause before a repeat, times the number of the try that failed. It comes before the clearing, so
 *  that a late answer arrives before the buffer is emptied and not after. */
export const RETRY_DELAY_MS = 300;
/** Sized to a break on the wire, not to anything about a browser. */
export const RESUME_MS = 100;

const SOURCE = 'docs/implementation-notes.md §3 and §9; each wait was set after a failure on the car';

export const STEPS: Steps = {
    againAfterMs: RETRY_DELAY_MS, faultRestMs: BREAK_SETTLE_MS, faultRounds: BREAK_RECOVERY_ROUNDS,
    settleMs: RESYNC_SETTLE_MS, quietMs: DRAIN_QUIET_MS, quietRounds: DRAIN_MAX_ROUNDS, resumeMs: RESUME_MS,
    source: SOURCE,
};

/** How a question is asked: how often in all, and when the line is cleared for it. */
export interface Asking {
    readonly tries: number;
    readonly steps: OwnSteps;
    /** Cancel Read stops it between two tries. */
    readonly cancellable?: true;
    /** A DME that says it is busy is asked again without using up a try. */
    readonly whileBusy?: true;
    /**
     * Every try is a question of its own to the link, so the marker goes in front of a repeat too. For
     * a repeat that can go out while the answer to the try before is still to come: after a long answer,
     * with no pause in front of it, or when the DME is later than the pause.
     */
    readonly apart?: true;
}

/** After a late answer and this much silence the DME did not hear the marker: it was still busy when that went
 *  out. The number is the one this app had before Mate; it was chosen on the simulated DME, not measured on a car. */
const MARK_AGAIN_MS = 300;

const asked = (steps: Omit<OwnSteps, 'source'>): OwnSteps => ({ settle: 'never', afterFault: 'started-again', clearAtEnd: false, markAgainAfterMs: MARK_AGAIN_MS, ...steps, source: SOURCE });

/**
 * Sent once, on the line as it is. A latched fault is not cleared here: in the middle of a flash that
 * would let the erase-failure fallback send ERASE again after what may have been a DME reset.
 */
export const ONCE: Asking = { tries: 1, steps: asked({ clear: 'after-a-failure' }) };
/** The same for a question that changes nothing: what is left on the line must not cost it its answer. */
export const ONE_READ: Asking = { tries: 1, steps: asked({ clear: 'when-waiting' }) };
/**
 * A chunk of a bulk read. The reference Ds2MemoryReader pauses 1 s x 4 per failing chunk; escalating from
 * 300 ms reaches 3 s without making the common single glitch wait a full second.
 */
export const BULK: Asking = { tries: 5, steps: asked({ clear: 'when-waiting', againAfterMs: RETRY_DELAY_MS, faultRestMs: BREAK_SETTLE_MS }), cancellable: true, apart: true };
/**
 * Inside a log. Two tries and no pause: a sample must never block long enough to starve the poll
 * cadence, and this is a mitigation for transient glitches, not a cure for a bad line.
 */
export const POLL: Asking = { tries: 2, steps: asked({ clear: 'when-waiting', againAfterMs: 0, faultRestMs: 0 }), apart: true };
/** Cleared and settled for before every try: a failed one leaves bytes behind that the next would read. */
export const ADAPT: Asking = { tries: 3, steps: asked({ clear: 'every-try', settle: 'always', againAfterMs: RETRY_DELAY_MS, faultRestMs: BREAK_SETTLE_MS }), whileBusy: true, apart: true };

export const DS2_FRAMING = {
    encode: (address: number, body: Uint8Array) => buildDs2Frame(address, body[0], body.subarray(1)),
    examine(bytes: Uint8Array, from?: number): FrameStep {
        if (bytes.length < 2) return { kind: 'more', total: 2 };
        // The address is checked before the length is trusted. Out of frame, a bogus length would consume up to
        // 253 further bytes (swallowing the NEXT response) or stall a whole timeout before the checksum.
        if (from !== undefined && bytes[0] !== from) return { kind: 'broken', reason: `out of frame, expected address 0x${from.toString(16)}, got ${toHex(bytes.subarray(0, 2))}` };
        const total = bytes[1];
        if (total < 4) return { kind: 'broken', reason: `invalid DS2 response length byte ${total}` };
        if (bytes.length < total) return { kind: 'more', total };
        try {
            const frame = parseDs2Frame(bytes.subarray(0, total));
            return { kind: 'frame', total, frame: { address: frame.address, body: bytes.slice(2, total - 1) } };
        } catch (e) {
            return { kind: 'broken', reason: (e as Error).message };
        }
    },
};

export const frameOf = (body: Uint8Array): Ds2Frame => parseDs2Frame(DS2_FRAMING.encode(DS2_DEFAULT_ADDRESS, body));

/** The blocks whose length has been seen on the car. */
const BLOCK_LENGTHS = new Map([STANDARD_MEASUREMENT_BLOCK, OPERATING_MEASUREMENTS_BLOCK, EGAS_MEASUREMENT_BLOCK]
    .map((block) => [block.selection, block.expectedLength]));
/** The two adaptation blocks: only what their fields need, because the length on record contradicts them. */
const LEAST_LENGTHS = new Map([STANDARD_ADAPTATIONS_BLOCK, OBSERVATION_ADAPTATIONS_BLOCK]
    .map((block) => [block.selection, minPayloadLength(block.fields)]));
const TAKEN_LENGTHS = new Set([...BLOCK_LENGTHS.values(), STANDARD_ADAPTATIONS_BLOCK.expectedLength, OBSERVATION_ADAPTATIONS_BLOCK.expectedLength]);

/**
 * The marker: a small read that goes in front of the next question once an answer failed to come. A DS2
 * answer does not say what was asked, so an answer that comes late has the right shape for the next
 * question too: a READ came out complete, with every block after that point in the wrong place. The DME
 * answers in turn, so when a length arrives that nobody else is waiting for, everything asked before it is over.
 *
 * A read and not a tester-present, because all acknowledgements look alike. Its bytes are the flash
 * counter, which every connect reads from this address anyway.
 */
const MARKER_ADDRESS = ServiceBlockLayout.master.address + ServiceBlockLayout.counterOffset;
/** Longer than any RAM read of ours, unlike every block's, and not a table of three-byte addresses. */
const MARKER_LENGTHS = Array.from({ length: Mss54HpDataTuneLayout.readChunkSize }, (_, i) => i)
    .filter((n) => n >= 37 && n % 2 === 1 && n % 3 !== 0 && !TAKEN_LENGTHS.has(n));

export function markerFor(open: readonly Uint8Array[]): Uint8Array | null {
    const waitedFor = new Set(open.filter((body) => body[0] === Ds2Control.READ_MEMORY).map((body) => body[body.length - 1]));
    const length = MARKER_LENGTHS.find((n) => !waitedFor.has(n));
    // Dozens of markers without one answer: this DME does not serve the read at all.
    if (length === undefined) return null;
    return Uint8Array.of(Ds2Control.READ_MEMORY, ...buildReadMemoryPayload(Mss54HpDataTuneLayout.readSegment, MARKER_ADDRESS, length));
}

/** Segment, next address, count and verdict. */
const WRITE_RESULT_LENGTH = 6;
/** Data that a status or an acknowledgement never carries. The longest is a flash write's verdict, 6 bytes. */
const LONGEST_SHORT_ANSWER = 8;

function judge(request: Uint8Array, { body }: Frame): Judgement {
    if (body[0] === Ds2Status.BUSY) return 'ask-again';
    if (body[0] !== Ds2Status.ACKNOWLEDGE) return 'declined';
    const length = body.length - 1;
    const fits = (yes: boolean) => (yes ? 'answer' : 'unrelated');
    switch (request[0]) {
        case Ds2Control.READ_MEMORY:
            return fits(length === request[request.length - 1]);
        case Ds2Control.READ_IO_STATUS: {
            const known = BLOCK_LENGTHS.get(request[1]);
            // A block of a length nobody expected is still handed on, and the caller says what is wrong with it.
            if (known !== undefined) return fits(length === known || !(TAKEN_LENGTHS.has(length) || MARKER_LENGTHS.includes(length)));
            return fits(length >= (LEAST_LENGTHS.get(request[1]) ?? 0));
        }
        case Ds2Control.READ_SYSTEM_ADDRESSES:
            return fits(length % 3 === 0);
        case Ds2Control.WRITE_MEMORY: {
            if (length > 0 && length < WRITE_RESULT_LENGTH) return 'unrelated';
            const said = parseWriteResult(frameOf(body));
            // An empty acknowledgement is legitimate for a control command.
            if (!said) return fits(length <= LONGEST_SHORT_ANSWER);
            const [, segment, a, b, c, count = 0] = request;
            // "It went wrong" is always for the caller, whatever stands beside it.
            if (said.verifyByte !== 1) return 'answer';
            if (said.segment !== segment) return 'unrelated';
            // Only a data write says where the next one goes; what a control command puts there is not on record.
            return fits(request.length <= 6 || said.nextAddress24 === ((a << 16) | (b << 8) | c) + count);
        }
        // The seed is long, and it is the only long answer to anything below.
        case Ds2Control.REQUEST_LOGIN_SEED:
            return 'answer';
        default:
            return fits(length <= LONGEST_SHORT_ANSWER);
    }
}

/** A DME that answers 0xA1 BUSY is working, not failing, so asking again has a budget of its own. The clear
 *  commits to EEPROM in well under a second; anything still busy after two is a different problem. */
const BUSY = { everyMs: 150, forMs: 13 * 150 };

const plain: Peer = {
    name: 'The DME', address: DS2_DEFAULT_ADDRESS, framing: DS2_FRAMING, judge,
    timing: { answerMs: RESPONSE_TIMEOUT_MS, restMs: 0 },
};

/**
 * One DME, described four ways. The marker belongs only in front of a question that brings data back: a
 * baud switch, a cam target or the end of the diagnostic mode must go out whether the DME answers or not.
 */
export const DME = {
    plain,
    data: { ...plain, marker: markerFor } as Peer,
    adaptations: { ...plain, marker: markerFor, timing: { ...plain.timing, busy: BUSY } } as Peer,
    clearing: { ...plain, timing: { ...plain.timing, busy: BUSY } } as Peer,
};

/** The questions whose answer is used as data, so that another question's answer must not be taken for it. */
export const BRINGS_DATA: ReadonlySet<number> = new Set([
    Ds2Control.READ_MEMORY, Ds2Control.READ_IO_STATUS, Ds2Control.READ_SYSTEM_ADDRESSES, Ds2Control.QUERY_ENCODING_CHECKSUM,
]);
/** What changes the DME or moves something. The link sends each of these once and never by itself again. */
export const CHANGES: ReadonlySet<number> = new Set([Ds2Control.WRITE_MEMORY, Ds2Control.SET_IO_STATUS, Ds2Control.REBOOT]);
/** Everything else this app sends. Clearing the adaptations is here because clearing twice clears the same. */
const HARMLESS_TWICE: ReadonlySet<number> = new Set([
    ...BRINGS_DATA, Ds2Control.CLEAR_ADAPTATIONS, Ds2Control.REQUEST_LOGIN_SEED, Ds2Control.REQUEST_BAUD_SWITCH,
    Ds2Control.KEEP_ALIVE, Ds2Control.END_DIAGNOSTIC_MODE,
]);

/** Asked right before every telegram. `refusal` is the cable's own word about a hazard. */
export function gateWith(refusal: (hazard: 'erase' | 'actuator') => string | null): Gate {
    return (_, body) => {
        const control = body[0];
        if (HARMLESS_TWICE.has(control)) return 'read';
        if (!CHANGES.has(control)) return { refused: `Control 0x${control.toString(16)} is not one this app sends` };
        const why = control === Ds2Control.WRITE_MEMORY ? refusal('erase') : control === Ds2Control.SET_IO_STATUS ? refusal('actuator') : null;
        return why ? { refused: why } : 'write';
    };
}

export function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}
