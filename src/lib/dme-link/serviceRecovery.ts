/**
 * Which stored service-block backup may be written back to the DME on the cable, and what proves it.
 *
 * The easy case is a DME that still reports its VIN: a backup qualifies when its VIN is equal. The
 * case this module exists for is the other one. FAST READ and the flash-counter reset both erase the
 * sector the VIN lives in, so a run cut off part-way leaves a DME that reports none — and asking for
 * an equal VIN then hides every backup from exactly the owner who needs one.
 *
 * What stands in for the VIN, in order of how much it proves:
 *
 *  1. What the sector still holds. Flash programming only clears bits, so a sector that is this
 *     backup, partly written back, can be MISSING bytes but can never hold a different one. One
 *     contradicting byte means the backup is another car's (or not this state), and it is refused.
 *  2. The car itself. The owner types the last seven characters of the VIN from the car or its
 *     papers; the list never shows them, so they cannot be copied off the screen.
 *
 * Pure: no storage, no link, no React. verify:service-recovery drives it directly.
 */
import { SERVICE_BLOCK_PAIR_LENGTH, ServiceBlockLayout, extractCounterFromServiceBlock, analyzeFlashCounter } from '@/ported/ds2-tool/flashCounter';
import { parseAifEntries, AIF_TOTAL_LENGTH } from '@/ported/ds2-tool/identity';

/** Last characters of the VIN the owner has to supply. Seven is the serial part, the one that
 *  differs between two cars of the same model and year. */
export const VIN_TAIL_LENGTH = 7;

const AIF_RECORD_LENGTH = 46;
const HALF = ServiceBlockLayout.master.length;
/** Erased and rewritten by the programming sequence itself, so it says nothing about identity. */
const PREP_MARKER_LENGTH = 4;

/**
 * Whether the record decodes, rather than being 'UNKNOWN' or the '?'-ridden decode of a half-written one.
 *
 * Not a check that it is a well-formed VIN. Lost flash reads 0xFF, which always decodes to '?', so
 * that is the whole test for damage — and a DME somebody gave a short or unusual VIN is intact and
 * must stay as fast to read as any other.
 */
export function vinReadable(vin: string | null | undefined): vin is string {
    return !!vin && vin !== 'UNKNOWN' && !vin.includes('?');
}

/**
 * Whether the VIN a backup is filed under can be read inside the backup.
 *
 * The VIN on the record came from the connect, not from these bytes, so a backup taken AFTER the
 * sector was damaged would carry the right VIN over an empty image — and, being the newest, be the
 * first one offered. Searched rather than looked up, because a stored backup does not carry the
 * DME's pointer table.
 */
export function backupHoldsVin(pair: Uint8Array, vin: string | undefined): boolean {
    if (!vinReadable(vin) || pair.length !== SERVICE_BLOCK_PAIR_LENGTH) return false;
    for (let at = 0; at + AIF_RECORD_LENGTH <= pair.length; at++) {
        if (pair[at] === 0xFF) continue;
        if (parseAifEntries(pair.subarray(at, at + AIF_RECORD_LENGTH))[0].vin === vin) return true;
    }
    return false;
}

/** The VIN in the sector as read just now, or null. `aifAddress` is the DME's own pointer. */
export function vinInBlocks(pair: Uint8Array, aifAddress: number | null): string | null {
    if (aifAddress === null) return null;
    const { master, slave } = ServiceBlockLayout;
    const at = aifAddress >= master.address && aifAddress < master.address + HALF ? aifAddress - master.address
        : aifAddress >= slave.address && aifAddress < slave.address + HALF ? HALF + aifAddress - slave.address
            : null;
    if (at === null) return null;
    const vin = parseAifEntries(pair.subarray(at, at + AIF_TOTAL_LENGTH)).filter(e => !e.isBlank).at(-1)?.vin;
    return vinReadable(vin) ? vin : null;
}

export interface BlockComparison {
    /** Non-blank backup bytes the DME holds exactly. */
    matching: number;
    /** Backup bytes the DME has lost (blank, or only partly programmed). */
    missing: number;
    /** Bytes the DME holds that programming this backup could never have produced. */
    contradicting: number;
    /** Bytes programmed on the DME where the backup is blank: the backup is the older of the two. */
    newerOnDme: number;
}

/** `counters` includes the flash-counter regions, which legitimately move on between two backups of
 *  one car. They count when asking "is this exactly it", and not when asking "whose is this". */
export function compareBlocks(dme: Uint8Array, backup: Uint8Array, counters: boolean): BlockComparison {
    const { counterOffset, counterLength, prepMarkerOffset } = ServiceBlockLayout;
    const out: BlockComparison = { matching: 0, missing: 0, contradicting: 0, newerOnDme: 0 };
    for (let i = 0; i < SERVICE_BLOCK_PAIR_LENGTH; i++) {
        const at = i % HALF;
        if (at >= prepMarkerOffset && at < prepMarkerOffset + PREP_MARKER_LENGTH) continue;
        if (!counters && at >= counterOffset && at < counterOffset + counterLength) continue;
        const d = dme[i], b = backup[i];
        if (b === 0xFF) { if (d !== 0xFF) out.newerOnDme++; continue; }
        if (d === b) out.matching++;
        else if ((d & b) === b) out.missing++;
        else out.contradicting++;
    }
    return out;
}

/** Whether the DME still holds everything `backup` recorded — nothing lost, nothing different. */
export function blocksIntact(dme: Uint8Array, backup: Uint8Array): boolean {
    const c = compareBlocks(dme, backup, true);
    return c.missing === 0 && c.contradicting === 0;
}

export type RestoreRefusal =
    | 'origin'          // PRACTICE against a real DME, either way round
    | 'incomplete'      // the backup does not contain the VIN it is filed under
    | 'otherVin'        // the DME reports a VIN, and it is not this one
    | 'otherContents'   // the DME holds bytes this backup cannot explain
    | 'lessThanErased'  // it lacks records this DME held when FAST READ erased it
    | 'notRead'         // no VIN, and the sector has not been read, so nothing can be compared
    | 'vinTail';        // no VIN, and the owner's characters are missing or do not match

export interface RestoreTarget {
    vin: string | null | undefined;
    mock: boolean;
    /** Both service blocks as read from this DME on this connection, or null. */
    blocks: Uint8Array | null;
    /**
     * The stored backups FAST READ took just before an erase that was never confirmed to have been
     * undone (see serviceInfoMarker.ts), one per car. Matched to a backup by VIN.
     */
    erased: readonly StoredBackup[];
}

export interface RestoreSource {
    vin?: string;
    mock?: boolean;
    buffer: ArrayBuffer;
}

export type StoredBackup = RestoreSource & { at: number };

/**
 * Whether READ should first take the 16 KB backup FAST READ needs.
 *
 * Never while the vehicle information is unconfirmed: what the sector holds then may be a restore cut
 * short, with a readable VIN over missing records. Filed as this car's backup it would be the newest,
 * and be written back in place of the whole one.
 */
export function shouldTakeFirstBackup(state: { mock: boolean; armed: boolean; suspect: boolean; canBoost: boolean }): boolean {
    return !state.mock && !state.armed && !state.suspect && state.canBoost;
}

/** Whether `source` is missing something the car held at the erase. Its VIN cannot tell: a restore
 *  cut short brings the VIN back before the records after it. */
function lacksErasedRecords(target: RestoreTarget, source: RestoreSource): boolean {
    const erased = target.erased.find(e => e.vin === source.vin);
    if (!erased) return false;
    const whole = new Uint8Array(erased.buffer);
    // A reference that is itself unusable must not hide the ones that are left.
    if (!backupHoldsVin(whole, erased.vin)) return false;
    // Counters included: in the slave they are nearly all there is to lose.
    return !blocksIntact(new Uint8Array(source.buffer), whole);
}

/**
 * Bytes `other` holds that `pair` has lost.
 *
 * A counter that merely differs is not a loss, since a reset takes it back to one slot used. One with
 * no slot used at all is: no DME that has been programmed is in that state, only an erased sector.
 */
function bytesLost(pair: Uint8Array, other: Uint8Array): number {
    const c = compareBlocks(pair, other, false);
    if (c.contradicting > 0) return 0;
    const { counterOffset, counterLength } = ServiceBlockLayout;
    let lost = c.missing;
    for (const base of [0, HALF]) {
        const at = base + counterOffset;
        const programmed = (p: Uint8Array) => p.subarray(at, at + counterLength).filter(b => b !== 0xFF).length;
        if (programmed(pair) === 0) lost += programmed(other);
    }
    return lost;
}

/**
 * The one judgement both the list and the write go through.
 *
 * `vinTail` is what the owner typed; pass `null` to ask "may this be OFFERED", which answers
 * everything except the tail. Null means it may proceed.
 */
export function refuseRestore(target: RestoreTarget, source: RestoreSource, vinTail: string | null): RestoreRefusal | null {
    if (Boolean(source.mock) !== target.mock) return 'origin';
    if (vinReadable(target.vin)) {
        if (source.vin !== target.vin) return 'otherVin';
        // A PRACTICE backup is a stand-in with no records in it, and goes only to a PRACTICE DME.
        if (target.mock) return null;
        if (!backupHoldsVin(new Uint8Array(source.buffer), source.vin)) return 'incomplete';
        return lacksErasedRecords(target, source) ? 'lessThanErased' : null;
    }
    const pair = new Uint8Array(source.buffer);
    if (!backupHoldsVin(pair, source.vin)) return 'incomplete';
    // Too short for the owner to prove it is this car's, so not offered.
    if (source.vin!.length < VIN_TAIL_LENGTH) return 'incomplete';
    if (!target.blocks) return 'notRead';
    if (compareBlocks(target.blocks, pair, false).contradicting > 0) return 'otherContents';
    if (lacksErasedRecords(target, source)) return 'lessThanErased';
    if (vinTail === null) return null;
    return vinTailMatches(source.vin!, vinTail) ? null : 'vinTail';
}

export function vinTailMatches(vin: string, typed: string): boolean {
    const tail = typed.trim().toUpperCase();
    return tail.length === VIN_TAIL_LENGTH && vin.endsWith(tail);
}

/** The VIN with the part the owner has to supply hidden. */
export function maskVin(vin: string): string {
    return vin.slice(0, -VIN_TAIL_LENGTH) + '•'.repeat(VIN_TAIL_LENGTH);
}

export interface RestoreCandidate {
    at: number;
    /** Masked when the owner still has to supply the tail. */
    vinLabel: string;
    /** Flash slots used when the backup was taken. */
    used: number;
    /** Null when the sector was not read, i.e. the DME still reports its VIN. */
    comparison: BlockComparison | null;
    /** Bytes another offered backup of the same car holds and this one does not. */
    lacks: number;
}

export function describeCandidate(target: RestoreTarget, source: RestoreSource & { at: number }): RestoreCandidate {
    const pair = new Uint8Array(source.buffer);
    const known = vinReadable(target.vin);
    return {
        at: source.at,
        vinLabel: !source.vin ? '—' : known ? source.vin : maskVin(source.vin),
        used: Math.max(...[pair.subarray(0, HALF), pair.subarray(HALF)]
            .map(half => analyzeFlashCounter('', 0, extractCounterFromServiceBlock(half)).used)),
        comparison: target.blocks ? compareBlocks(target.blocks, pair, false) : null,
        lacks: 0,
    };
}

export interface RestoreOffer {
    candidates: RestoreCandidate[];
    /** Backups left out: another car's, incomplete, or short of what was erased. */
    withheld: number;
    /** The one to select on opening, or null when the owner has to say. */
    preselected: number | null;
}

/**
 * What the recovery phase offers, best first: the backup taken at the unconfirmed erase, then the
 * ones that lack nothing, then the rest, each newest first.
 *
 * Preselected only when it is known to be this car's and holds everything the others do. The newest
 * is not that by itself.
 */
export function offerBackups(target: RestoreTarget, stored: readonly StoredBackup[]): RestoreOffer {
    const usable = stored.filter(r => refuseRestore(target, r, null) === null);
    const lacks = (r: StoredBackup) => Math.max(0, ...usable
        .filter(o => o !== r && o.vin === r.vin)
        .map(o => bytesLost(new Uint8Array(r.buffer), new Uint8Array(o.buffer))));
    const isErased = (at: number) => target.erased.some(e => e.at === at);
    const candidates = usable
        .map(r => ({ ...describeCandidate(target, r), lacks: lacks(r) }))
        .sort((a, b) => Number(isErased(b.at)) - Number(isErased(a.at))
            || Number(a.lacks > 0) - Number(b.lacks > 0)
            || b.at - a.at);
    const [best] = candidates;
    // The newest being short of an older one means records were lost or removed in between, and
    // which of the two is wanted is not something the bytes can say.
    const newest = Math.max(...candidates.map(c => c.at));
    const sure = best && vinReadable(target.vin) && (isErased(best.at) || best.at === newest);
    return { candidates, withheld: stored.length - usable.length, preselected: sure ? best.at : null };
}
