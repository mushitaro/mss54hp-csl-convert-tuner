import { ds2Peer, type Ds2Device, type Ds2Options } from '../ds2/peer.ts';
import type { Peer, Timing } from '../peer.ts';

/** There is no login. */
export const KOMBI46_TIMING: Timing = { answerMs: 500, betweenBytesMs: 20, restMs: 25 };

export const EEPROM_SEGMENT = 0x03;
export const EEPROM_WORD_BYTES = 2;

const CLUSTER = {
    address: 0x80,
    timing: KOMBI46_TIMING,
    // Only the EEPROM is known to be counted in words; how the other segments count is on no record here.
    memoryBytes: (segment, count) => (segment === EEPROM_SEGMENT ? count * EEPROM_WORD_BYTES : null),
} satisfies Omit<Ds2Device, 'name'>;

/** The same address for both: which one it is, the identity says. */
export const kombi46Peer = (options?: Ds2Options): Peer => ds2Peer({ name: 'KOMBI46', ...CLUSTER }, options);
export const kombi46rPeer = (options?: Ds2Options): Peer => ds2Peer({ name: 'KOMBI46R', ...CLUSTER }, options);
