import type { LoginRules } from '../ds2/login.ts';
import { ds2Peer, type Ds2Device, type Ds2LoginOptions } from '../ds2/peer.ts';
import type { Peer, Timing } from '../peer.ts';

const DOCUMENTED: Timing = { answerMs: 500, betweenBytesMs: 20, restMs: 25 };
/**
 * One car, and measured only on 20 short telegrams of up to 64 bytes. 24 KiB in pieces of 120 also came with none
 * asked twice (205 reads), but the rest between those was not measured.
 */
export const SMG2_TIMING: Timing = {
    ...DOCUMENTED,
    shownRest: { ms: 5, source: 'a recording of one car' },
};
/** While it logs in, the SGBD rests this long. */
const LOGIN_REST_MS = 50;

/** The numbers are 0 to 45, and BMW's job sends the key even when the first byte is 0. */
const LOGIN: LoginRules = { numbers: 46, zeroMeansNoKey: false, answerMs: 1000 };

const SMG2: Ds2Device = {
    name: 'SMG II',
    address: 0x32,
    timing: SMG2_TIMING,
    loginTiming: { ...DOCUMENTED, restMs: LOGIN_REST_MS },
    memoryBytes: (_segment, count) => count,
    login: LOGIN,
};

export const smg2Peer = (options: Ds2LoginOptions): Peer => ds2Peer(SMG2, options);
