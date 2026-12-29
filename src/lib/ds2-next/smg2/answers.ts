import {
    bigEndian, cut, hexDigits, needBytes, readAddresses, readTexts, type AddressFields, type Span, type TextFields,
} from '../ds2/bytes.ts';
import {
    unpackDate, unpackVin, USER_INFO_ENTRY_BYTES, VIN_BYTES, VIN_LETTERS, type CalendarDate,
} from '../ds2/user-info.ts';

/* A byte that is in no field here has no name in BMW's jobs either, or its place is not certain. */

const IDENTITY = {
    partNumber: [0, 6],
    hardwareNumber: [7, 8],
    codingIndex: [9, 10],
    diagnosisIndex: [11, 12],
    busIndex: [13, 14],
    buildWeek: [15, 16],
    buildYear: [17, 18],
    supplierNumber: [19, 28],
    softwareNumber: [29, 30],
    serialNumber: [31, 32],
} as const satisfies Record<string, Span>;
export type Identity = TextFields<typeof IDENTITY>;

export function readIdentity(data: Uint8Array): Identity {
    needBytes(data, 33, 'the identity');
    return readTexts(data, IDENTITY);
}

const SYSTEM_ADDRESSES = {
    dataReference: [45, 47],
    hardwareReference: [54, 56],
    programReference: [57, 59],
    userInfo: [60, 62],
    longestRequest: [63, 65],
    baudRates: [69, 71],
} as const satisfies Record<string, Span>;
export type SystemAddresses = AddressFields<typeof SYSTEM_ADDRESSES>;

export function readSystemAddresses(data: Uint8Array): SystemAddresses {
    needBytes(data, 72, 'the system address list');
    return readAddresses(data, SYSTEM_ADDRESSES);
}

const MAKER_ADDRESSES = {
    softwareRelease: [0, 2],
    testProof: [3, 5],
    partNumber: [6, 8],
    makerHardware: [9, 11],
    hardwareNumber: [12, 14],
    makerSoftware: [15, 17],
    identitySoftwareNumber: [18, 20],
    buildWeek: [21, 23],
    buildYear: [24, 26],
    supplierNumber: [27, 29],
    softwareNumber: [30, 32],
    changeIndex: [33, 35],
    serialNumber: [36, 38],
} as const satisfies Record<string, Span>;
/** A value of two bytes, not an address. */
const MAKER_PROGRAMMING_VOLTAGE: Span = [45, 46];
export type MakerAddresses = AddressFields<typeof MAKER_ADDRESSES> & { readonly programmingVoltage: Uint8Array };

export function readMakerAddresses(data: Uint8Array): MakerAddresses {
    needBytes(data, 47, 'the maker address list');
    return { ...readAddresses(data, MAKER_ADDRESSES), programmingVoltage: cut(data, MAKER_PROGRAMMING_VOLTAGE) };
}

/** The first byte is also a status to the SGBD. No table says which value means what. */
const HARDWARE_REFERENCE = { makerMark: [0, 2], project: [3, 7] } as const satisfies Record<string, Span>;
const DATA_REFERENCE = {
    ...HARDWARE_REFERENCE, programVersion: [8, 11], dataSet: [12, 15],
} as const satisfies Record<string, Span>;
const PROGRAM_REFERENCE = {
    ...HARDWARE_REFERENCE, programVersion: [8, 11], bmwHardware: [36, 42], bmwProgramVersion: [57, 63],
} as const satisfies Record<string, Span>;
export type HardwareReference = TextFields<typeof HARDWARE_REFERENCE>;
export type DataReference = TextFields<typeof DATA_REFERENCE>;
export type ProgramReference = TextFields<typeof PROGRAM_REFERENCE>;

/** How many bytes the jobs read. */
export const REFERENCE_BYTES = 16;
export const PROGRAM_REFERENCE_BYTES = 70;

export const readHardwareReference = (bytes: Uint8Array): HardwareReference => readTexts(bytes, HARDWARE_REFERENCE);
export const readDataReference = (bytes: Uint8Array): DataReference => readTexts(bytes, DATA_REFERENCE);
export const readProgramReference = (bytes: Uint8Array): ProgramReference => readTexts(bytes, PROGRAM_REFERENCE);

export interface UserInfoEntry {
    /** `null` when a six-bit value has no letter. */
    readonly vin: string | null;
    readonly date: CalendarDate;
    readonly softwareNumber: number;
    /** `null` when its value has no letter. */
    readonly change: string | null;
    readonly authorityNumber: number;
    readonly assemblyNumber: number;
    readonly serialNumber: string;
    readonly dealerNumber: number;
    readonly km: number;
    readonly programNumber: string;
    readonly bytes: Uint8Array;
}

/** Unlike MSS54's, the job looks at the first byte only. */
const BLANK = 0xff;
const KM_PER_COUNT = 600;

/** `null` for a blank entry. */
export function readUserInfoEntry(bytes: Uint8Array): UserInfoEntry | null {
    needBytes(bytes, USER_INFO_ENTRY_BYTES, 'a user info entry');
    if (bytes[0] === BLANK) return null;
    const number = (...span: Span) => bigEndian(cut(bytes, span));
    return {
        vin: unpackVin(bytes.slice(0, VIN_BYTES)),
        date: unpackDate(number(14, 15)),
        softwareNumber: number(17, 19),
        // The low 4 bits of byte 20 and the high 2 of the next one.
        change: VIN_LETTERS[(number(20, 21) >> 6) & 0x3f] ?? null,
        authorityNumber: number(23, 25),
        assemblyNumber: number(27, 29),
        serialNumber: String.fromCharCode(...cut(bytes, [31, 35])),
        dealerNumber: number(37, 38),
        km: bytes[40]! * KM_PER_COUNT,
        programNumber: hexDigits(cut(bytes, [42, 44])),
        bytes,
    };
}
