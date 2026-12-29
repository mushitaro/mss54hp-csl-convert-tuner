/**
 * A note that the vehicle information in a DME has been erased and not yet seen back.
 *
 * Written immediately before the erase and removed only when the restore has been read back. It has
 * to outlive the page: if the tab is closed or the browser is killed mid-restore, the next connect
 * may well read a VIN — an earlier AIF record is written back before a later one — and look healthy.
 *
 * localStorage, because it is synchronous: the note is on disk before the erase telegram leaves.
 */
const KEY = 'mss54hp:service-info-unverified';

export interface ServiceInfoMarker {
    /** VIN the DME reported before the erase. */
    vin: string;
    /** `at` of the stored backup that holds what was erased. */
    at: number;
}

/** Throws when it cannot be stored. The caller must then not erase. */
export function markServiceInfoUnverified(marker: ServiceInfoMarker): void {
    localStorage.setItem(KEY, JSON.stringify(marker));
}

export function readServiceInfoMarker(): ServiceInfoMarker | null {
    try {
        const m = JSON.parse(localStorage.getItem(KEY) ?? 'null');
        return m && typeof m.vin === 'string' && typeof m.at === 'number' ? m : null;
    } catch {
        return null;
    }
}

export function clearServiceInfoMarker(): void {
    try { localStorage.removeItem(KEY); } catch { /* a stale note asks for one more check, no more */ }
}
