import { bigEndian, cut, hexDigits, mapSpans, needBytes, type Span } from '../ds2/bytes.ts';
import { body } from '../ds2/framing.ts';
import { ask, askIdentity, readMemory } from '../ds2/read.ts';
import { request } from '../ds2/requests.ts';
import type { Talk } from '../peer.ts';
import { EEPROM_SEGMENT, EEPROM_WORD_BYTES } from './peer.ts';

/* The instrument cluster. */

export type Cluster = 'KOMBI46' | 'KOMBI46R';

export const kombi46Request = {
    distance: () => body(0x02, 0x01),
    vinTail: () => body(0x02, 0x02),
    /** All of them come at once. */
    faults: () => request.faults(1),
    /** KOMBI46: all ports at once. */
    inputs: (ports: readonly number[]) => body(0x0b, 0x14, ...ports),
    /** KOMBI46R: one port. */
    input: (port: number) => body(0x0b, 0x14, port, 0x00),
    analog: () => request.liveBlock(0x0a),
} as const;

/** One byte each, as two hex digits. The SGBD has names for the software and the supplier in tables. */
const IDENTITY = {
    hardwareNumber: 4,
    codingIndex: 5,
    diagnosisIndex: 6,
    busIndex: 7,
    buildWeek: 8,
    buildYear: 9,
    supplier: 10,
    softwareNumber: 11,
    canIndex: 12,
    changeIndex: 13,
} as const satisfies Record<string, number>;
export type Identity = Readonly<Record<'partNumber' | keyof typeof IDENTITY, string>>;

export async function identity(talk: Talk): Promise<Identity> {
    const data = await askIdentity(talk);
    needBytes(data, 14, 'the identity');
    const single = (Object.keys(IDENTITY) as (keyof typeof IDENTITY)[])
        .map((name) => [name, hexDigits(data.slice(IDENTITY[name], IDENTITY[name] + 1))] as const);
    return {
        ...(Object.fromEntries(single) as Record<keyof typeof IDENTITY, string>),
        partNumber: hexDigits(data.slice(0, 4)).replace(/^0+/, ''),
    };
}

/** The last seven of the VIN: two letters, five digits. `null` when that is not what stands there. */
export async function vinTail(talk: Talk): Promise<string | null> {
    const data = await ask(talk, kombi46Request.vinTail());
    needBytes(data, 6, 'the end of the VIN');
    const text = String.fromCharCode(data[1]!, data[2]!) + hexDigits(data.slice(3, 6)).slice(0, 5);
    return /^[A-Z]{2}[0-9]{5}$/.test(text) ? text : null;
}

/** In km. `null` when the digits are not digits. */
export async function distance(talk: Talk): Promise<number | null> {
    const data = await ask(talk, kombi46Request.distance());
    needBytes(data, 4, 'the distance');
    const digits = hexDigits(data.slice(1, 4));
    return /^[0-9]+$/.test(digits) ? Number(digits) : null;
}

export interface FaultEntry {
    /** The key of the place in BMW's tables. */
    readonly place: number;
    /** Numbers in BMW's table of kinds: bit 0 is 1, bit 6 is 7. */
    readonly kinds: readonly number[];
    readonly frequency: number;
}
const FAULT_BYTES = 3;
const KIND_BITS = 7;

export async function faults(talk: Talk): Promise<FaultEntry[]> {
    const data = await ask(talk, kombi46Request.faults());
    needBytes(data, 1, 'the fault memory');
    const count = data[0]!;
    needBytes(data, 1 + count * FAULT_BYTES, `a memory of ${count} faults`);
    return Array.from({ length: count }, (_, i) => {
        const [place = 0, kinds = 0, frequency = 0] = data.subarray(1 + i * FAULT_BYTES);
        const bits = Array.from({ length: KIND_BITS }, (__, bit) => bit).filter((bit) => (kinds & (1 << bit)) !== 0);
        return { place, kinds: bits.map((bit) => bit + 1), frequency };
    });
}

/** In words, as `address` and `count` below. */
const EEPROM_PIECE = 16;
const EEPROM_END = { KOMBI46: 0x100, KOMBI46R: 0x400 } as const satisfies Record<Cluster, number>;

/** `address` and `count` are in words; two bytes come back for each, in the order they were sent. */
export const eeprom = (talk: Talk, cluster: Cluster, address: number, count: number): Promise<Uint8Array> =>
    readMemory(talk, {
        segment: EEPROM_SEGMENT, address, count, piece: EEPROM_PIECE, end: EEPROM_END[cluster], bytesPerUnit: EEPROM_WORD_BYTES,
    });

/** The ports BMW's jobs read. */
const PORTS = {
    KOMBI46: [0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06],
    KOMBI46R: [0x00, 0x03, 0x05, 0x06, 0x09, 0x0d, 0x0e],
} as const satisfies Record<Cluster, readonly number[]>;

export interface InputPort {
    readonly port: number;
    readonly value: number;
}

export async function inputs(talk: Talk, cluster: Cluster): Promise<InputPort[]> {
    const ports = PORTS[cluster];
    if (cluster === 'KOMBI46') {
        const data = await ask(talk, kombi46Request.inputs(ports));
        needBytes(data, ports.length, 'the inputs');
        return ports.map((port, i) => ({ port, value: data[i]! }));
    }
    const all: InputPort[] = [];
    for (const port of ports) {
        const data = await ask(talk, kombi46Request.input(port));
        needBytes(data, 1, 'an input');
        all.push({ port, value: data[0]! });
    }
    return all;
}

/** Where each number stands in the answer, under the names the caller has for them. */
export type AnalogLayout<K extends string> = Readonly<Record<K, Span>>;

/**
 * Counts of the converter. What the bytes are called is BMW's and not in this part, so the caller brings the layout
 * for its cluster. Nobody has measured what the counts mean on a cluster.
 */
export async function analog<K extends string>(talk: Talk, layout: AnalogLayout<K>): Promise<Record<K, number>> {
    const data = await ask(talk, kombi46Request.analog());
    needBytes(data, 10, 'the analog values');
    return mapSpans(layout, (span) => bigEndian(cut(data, span)));
}
