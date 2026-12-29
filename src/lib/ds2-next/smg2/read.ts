import { bigEndian } from '../ds2/bytes.ts';
import { Ds2Failure } from '../failure.ts';
import { ask, askIdentity, readMemory, type PieceOption } from '../ds2/read.ts';
import { body } from '../ds2/framing.ts';
import { request } from '../ds2/requests.ts';
import { lastEntry, USER_INFO_ENTRY_BYTES, type UserInfo } from '../ds2/user-info.ts';
import type { Talk } from '../peer.ts';
import {
    PROGRAM_REFERENCE_BYTES, readDataReference, readHardwareReference, readIdentity, readMakerAddresses,
    readProgramReference, readSystemAddresses, readUserInfoEntry, REFERENCE_BYTES,
    type DataReference, type HardwareReference, type Identity, type MakerAddresses, type ProgramReference,
    type SystemAddresses, type UserInfoEntry,
} from './answers.ts';
import { readFault, readFaultSummary, type FaultEntry, type FaultSummary } from './faults.ts';

export type {
    DataReference, HardwareReference, Identity, MakerAddresses, ProgramReference, SystemAddresses, UserInfoEntry,
} from './answers.ts';
export type { FaultEntry, FaultSummary, RawCondition } from './faults.ts';

/** The requests MSS54 does not have. */
export const smg2Request = {
    shadowFault: (number: number) => body(0x14, number),
    testStamp: () => body(0x0e),
    coding: (block: 0 | 1) => body(0x08, block),
    gearboxData: () => body(0x40, 0x02),
} as const;

export const identity = async (talk: Talk): Promise<Identity> => readIdentity(await askIdentity(talk));

export const systemAddresses = async (talk: Talk): Promise<SystemAddresses> =>
    readSystemAddresses(await ask(talk, request.systemAddresses()));

export const makerAddresses = async (talk: Talk): Promise<MakerAddresses> =>
    readMakerAddresses(await ask(talk, request.makerAddresses()));

// The data bytes as they come: what they mean is in the results of the SGBD's jobs.
export const checksums = (talk: Talk): Promise<Uint8Array> => ask(talk, request.checksums());
export const testStamp = (talk: Talk): Promise<Uint8Array> => ask(talk, smg2Request.testStamp());
export const coding = (talk: Talk, block: 0 | 1): Promise<Uint8Array> => ask(talk, smg2Request.coding(block));
export const gearboxData = (talk: Talk): Promise<Uint8Array> => ask(talk, smg2Request.gearboxData());
export const liveBlock = (talk: Talk, block: number): Promise<Uint8Array> => ask(talk, request.liveBlock(block));

/** FLASH, RAM, ROM and E2PROM are all segment 0; the address alone tells them apart. */
const SEGMENT = 0x00;
/**
 * How much to ask for at once. One car sent this much in 205 reads, none of them asked twice. The module names
 * its own limit (`longestRequest`), but not in which unit; a caller can ask for smaller pieces.
 */
const PIECE = 120;

export const memory = (
    talk: Talk, address: number, count: number, { mostAtOnce = PIECE }: PieceOption = {},
): Promise<Uint8Array> => readMemory(talk, { segment: SEGMENT, address, count, piece: mostAtOnce });

export const dataReference = async (talk: Talk, at: SystemAddresses, options?: PieceOption): Promise<DataReference> =>
    readDataReference(await memory(talk, at.dataReference.address, REFERENCE_BYTES, options));
export const hardwareReference = async (talk: Talk, at: SystemAddresses, options?: PieceOption): Promise<HardwareReference> =>
    readHardwareReference(await memory(talk, at.hardwareReference.address, REFERENCE_BYTES, options));
export const programReference = async (talk: Talk, at: SystemAddresses, options?: PieceOption): Promise<ProgramReference> =>
    readProgramReference(await memory(talk, at.programReference.address, PROGRAM_REFERENCE_BYTES, options));

/** The byte as it stands there. The SGBD reports 9 less; what it counts is not certain. */
export const longestRequest = async (talk: Talk, at: SystemAddresses): Promise<number> =>
    (await memory(talk, at.longestRequest.address, 1))[0]!;

const BAUD_RATE_BYTES = 3;
/** The n-th speed of the module's table, from 1. How many it has is not known. */
export async function baudRate(talk: Talk, at: SystemAddresses, number: number): Promise<number> {
    if (!(number >= 1)) throw new Ds2Failure('bad-request', 'the table of speeds begins with number 1');
    return bigEndian(await memory(talk, at.baudRates.address + BAUD_RATE_BYTES * (number - 1), BAUD_RATE_BYTES));
}

export const userInfo = (
    talk: Talk, { userInfo: first }: SystemAddresses, options?: PieceOption,
): Promise<UserInfo<UserInfoEntry>> =>
    lastEntry(async (index) => readUserInfoEntry(
        await memory(talk, first.address + index * USER_INFO_ENTRY_BYTES, USER_INFO_ENTRY_BYTES, options)));

export const faultSummary = async (talk: Talk): Promise<FaultSummary> => readFaultSummary(await ask(talk, request.faults(0)));

/** The SGBD asks for no more. */
const MOST_FAULTS = 16;

/** The first answer tells how many there are, so the summary is not needed for it. */
async function allFaults(talk: Talk, requestFor: (number: number) => Uint8Array): Promise<FaultEntry[]> {
    const entries: FaultEntry[] = [];
    let expected = 1;
    while (entries.length < expected) {
        const { count, entry } = readFault(await ask(talk, requestFor(entries.length + 1)));
        if (entry === null) break;
        if (entries.length === 0) expected = Math.min(count, MOST_FAULTS);
        entries.push(entry);
    }
    return entries;
}
export const faults = (talk: Talk): Promise<FaultEntry[]> => allFaults(talk, request.faults);
/** Laid out as `faults`: the two jobs have the same code but for the command. */
export const shadowFaults = (talk: Talk): Promise<FaultEntry[]> => allFaults(talk, smg2Request.shadowFault);
