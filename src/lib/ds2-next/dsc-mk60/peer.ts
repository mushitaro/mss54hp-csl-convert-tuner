import { body } from '../ds2/framing.ts';
import { TESTER, kwpFraming } from '../kwp/framing.ts';
import type { Frame, Judgement, Peer, Timing } from '../peer.ts';

const ADDRESS = 0x29;
/** What the module's SGBD sets for the line. */
export const DSC_MK60_TIMING: Timing = { answerMs: 1000, betweenBytesMs: 20, restMs: 25 };

/** A yes is the service plus 40, a no is 7F, the service, a code. */
const YES = 0x40;
const NO = 0x7f;
/** KWP2000's "busy, repeat request", and "correctly received, response pending". */
const ASK_AGAIN = 0x21;
const RESPONSE_PENDING = 0x78;

export const dscMk60Request = {
    identity: () => body(0x1a, 0x80),
    faults: () => body(0x18, 0x02, 0xff, 0xff),
    keepDiagnosis: () => body(0x3e),
    endDiagnosis: () => body(0x20),
} as const;

export interface DscMk60Options {
    /** `DSC_MK60_TIMING` unless given. */
    readonly timing?: Timing;
    /** How often to send `keepDiagnosis`. No source says how often is enough, so there is no default. */
    readonly keepAliveMs?: number;
}

export const dscMk60Peer = ({ timing = DSC_MK60_TIMING, keepAliveMs }: DscMk60Options = {}): Peer => ({
    name: 'DSC MK60',
    address: ADDRESS,
    framing: kwpFraming,
    timing,
    judge,
    // Our own requests name the module as the target, its answers name it as the source.
    isOwn: (bytes) => bytes[1] === TESTER && bytes[2] === ADDRESS,
    parting: dscMk60Request.endDiagnosis(),
    ...(keepAliveMs !== undefined && { keepAlive: { body: dscMk60Request.keepDiagnosis(), everyMs: keepAliveMs } }),
});

function judge(sent: Uint8Array, { address, body: [first, service, code] }: Frame): Judgement {
    if (address !== ADDRESS) return 'unrelated';
    if (first === sent[0]! + YES) return 'answer';
    if (first !== NO || service !== sent[0]) return 'unrelated';
    if (code === RESPONSE_PENDING) return 'wait';
    return code === ASK_AGAIN ? 'ask-again' : 'declined';
}
