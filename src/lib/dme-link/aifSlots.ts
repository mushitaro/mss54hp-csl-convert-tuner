import { USER_INFO_ENTRY_BYTES, USER_INFO_MOST_ENTRIES } from '../ds2-next/ds2/user-info.ts';
import { readUserInfoEntry } from '../ds2-next/mss54/user-info.ts';
import { decodeDataStand } from './identity';

/** All the entries of the user-info field, blank or not. */
export const AIF_ENTRIES_BYTES = USER_INFO_ENTRY_BYTES * USER_INFO_MOST_ENTRIES;

export interface AifSlot {
    /** Nothing was ever written here. A damaged entry is not blank. */
    blank: boolean;
    /** Null when the entry is blank or its VIN cannot be read. */
    vin: string | null;
    softwareNumber: string;
}

/**
 * The entries of a user-info field already in memory: a dump, a stored backup, the sector FAST READ is
 * about to erase.
 *
 * ds2-next takes an entry that starts with FF for blank, as BMW's job does, and that is right for asking a
 * healthy DME for its VIN. These callers ask whether anything was lost, so an entry that has lost only its
 * first bytes must not look like one that was never there.
 */
export function readAifSlots(field: Uint8Array): AifSlot[] {
    const slots: AifSlot[] = [];
    for (let at = 0; at + USER_INFO_ENTRY_BYTES <= field.length && slots.length < USER_INFO_MOST_ENTRIES; at += USER_INFO_ENTRY_BYTES) {
        const bytes = field.slice(at, at + USER_INFO_ENTRY_BYTES);
        slots.push(bytes.every(b => b === 0xFF) || bytes.every(b => b === 0)
            ? { blank: true, vin: null, softwareNumber: '' }
            : { blank: false, vin: readUserInfoEntry(bytes)?.vin ?? null, softwareNumber: decodeDataStand(bytes.subarray(17, 22)) });
    }
    return slots;
}
