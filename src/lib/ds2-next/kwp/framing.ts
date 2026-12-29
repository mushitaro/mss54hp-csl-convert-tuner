import { Ds2Failure } from '../failure.ts';
import type { Framing, FrameStep } from '../peer.ts';

/*
 * KWP2000's messages as BMW puts them on the DS2 line: format, target, source, length, content..., check. The check
 * is the XOR of all bytes before it, as in DS2, not KWP2000's sum.
 *
 * A first byte of B8 says that a length byte follows the source. Any other from 80 to BF has the length in its
 * low 6 bits, and no length byte.
 */

/** The side that asks. */
export const TESTER = 0xf1;
const WITH_LENGTH_BYTE = 0xb8;
const FORMAT_FROM = 0x80;
const FORMAT_TO = 0xbf;
const LENGTH_IN_FORMAT = 0x3f;
const SOURCE_AT = 2;
const LENGTH_AT = 3;
const CHECK_BYTES = 1;

const xor = (bytes: Uint8Array) => bytes.reduce((sum, b) => sum ^ b, 0);

export const kwpFraming: Framing = {
    /** Always with the length byte, as all 518 recorded messages to DSC MK60 have it. */
    encode(address, content) {
        if (content.length === 0 || content.length > 0xff) throw new Ds2Failure('bad-request', 'a message has 1 to 255 bytes of content');
        const head = Uint8Array.from([WITH_LENGTH_BYTE, address, TESTER, content.length, ...content]);
        return Uint8Array.from([...head, xor(head)]);
    },

    /** The address given back is the sender's. */
    examine(bytes): FrameStep {
        const [format] = bytes;
        if (format === undefined) return { kind: 'more', total: 1 };
        if (format < FORMAT_FROM || format > FORMAT_TO) return { kind: 'broken', reason: 'a message cannot begin like this' };
        const hasLengthByte = format === WITH_LENGTH_BYTE;
        const contentAt = hasLengthByte ? LENGTH_AT + 1 : LENGTH_AT;
        if (bytes.length < contentAt) return { kind: 'more', total: contentAt };
        const length = hasLengthByte ? bytes[LENGTH_AT]! : format & LENGTH_IN_FORMAT;
        if (length === 0) return { kind: 'broken', reason: 'a message has content' };
        const total = contentAt + length + CHECK_BYTES;
        if (bytes.length < total) return { kind: 'more', total };
        const whole = bytes.subarray(0, total);
        if (xor(whole) !== 0) return { kind: 'broken', reason: 'the check does not come out' };
        return { kind: 'frame', total, frame: { address: whole[SOURCE_AT]!, body: whole.slice(contentAt, -CHECK_BYTES) } };
    },
};
