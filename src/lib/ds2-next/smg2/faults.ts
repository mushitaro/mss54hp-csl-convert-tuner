import { bigEndian, needBytes } from '../ds2/bytes.ts';

/*
 * Words, units and factors are in BMW's tables, which this part does not carry; it hands over the numbers they are
 * looked up with.
 */

const ENTRY_BYTES = 64;
/** The number in BMW's table of kinds for each bit, from bit 0. */
const KIND_OF_BIT = [1, 2, 3, 4, 5, 5, 7, 8] as const;
const PRESENT = 1 << 6;
const SPORADIC = 1 << 7;
const FREQUENCY_OFFSET = 40;
const SETS_AT = 4;
const SETS = 3;
const VALUES = 10;
const VALUE_BYTES = 2;
const KM_PER_COUNT = 10;

/** Two bytes as they came. `readCondition` makes a number of them. */
export type RawCondition = Uint8Array;

export interface FaultEntry {
    /** The key of the place in BMW's tables. */
    readonly place: number;
    /** Numbers in BMW's table of kinds, each once. */
    readonly kinds: readonly number[];
    /** A fault with both bits set is sporadic to the SGBD. */
    readonly state: 'sporadic' | 'present' | 'neither';
    readonly frequency: number;
    /** What was noted, three times ten values. BMW's tables say what the ten are for the place. */
    readonly sets: readonly (readonly RawCondition[])[];
    readonly bytes: Uint8Array;
}

export interface FaultSummary {
    readonly count: number;
    readonly kmNow: number;
    readonly kmLastCleared: number;
}

/** The answer to number 0. */
export function readFaultSummary(data: Uint8Array): FaultSummary {
    needBytes(data, 5, 'the head of the fault memory');
    const km = (at: number) => bigEndian(data.subarray(at, at + 2)) * KM_PER_COUNT;
    return { count: data[0]!, kmNow: km(1), kmLastCleared: km(3) };
}

/** The answer to number n: how many faults there are, and one of them. `null` when there is none. */
export function readFault(bytes: Uint8Array): { count: number; entry: FaultEntry | null } {
    if (bytes[0] === 0) return { count: 0, entry: null };
    needBytes(bytes, ENTRY_BYTES, 'a fault entry');
    const count = bytes[0]!;
    const kinds = bytes[2]!;
    const condition = (set: number, n: number) => {
        const at = SETS_AT + (set * VALUES + n) * VALUE_BYTES;
        return bytes.slice(at, at + VALUE_BYTES);
    };
    const entry: FaultEntry = {
        place: bytes[1]!,
        kinds: [...new Set(KIND_OF_BIT.filter((_, bit) => (kinds & (1 << bit)) !== 0))],
        state: (kinds & SPORADIC) !== 0 ? 'sporadic' : (kinds & PRESENT) !== 0 ? 'present' : 'neither',
        frequency: Math.max(1, bytes[3]! - FREQUENCY_OFFSET),
        sets: Array.from({ length: SETS }, (_, set) => Array.from({ length: VALUES }, (__, n) => condition(set, n))),
        bytes,
    };
    return { count, entry };
}

/** How to read one kind of condition. The rules are in BMW's tables, so the caller brings them. */
export interface ConditionRule {
    readonly form: 'low byte' | 'signed' | 'unsigned';
    /** The bits that count, or `null` for all of them. */
    readonly mask: number | null;
    /** The masked bits are a code to look up. Otherwise they are 0 or 1: whether any is set. */
    readonly isCode: boolean;
    readonly times: number;
    readonly over: number;
    readonly plus: number;
}

export function readCondition(raw: RawCondition, { form, mask, isCode, times, over, plus }: ConditionRule): number {
    needBytes(raw, VALUE_BYTES, 'a condition');
    let value = bigEndian(raw.subarray(0, VALUE_BYTES));
    if (form === 'low byte') value &= 0xff;
    if (form === 'signed' && value > 0x7fff) value -= 0x10000;
    if (mask !== null) {
        const left = value & mask;
        value = isCode ? left : left === 0 ? 0 : 1;
    }
    return (value * times) / over + plus;
}
