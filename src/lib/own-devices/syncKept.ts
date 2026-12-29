import { gunzipB64, gzipB64 } from '@/lib/session-sync/owner-sync';
import { ownerApi } from '@/lib/session-sync/ownerApi';
import { readDefinition, writeDefinition } from '@/lib/material/store';
import { KEPT_ARRIVED, mergeItems, mineOf, readItems, sameItems, writeItems, type Items } from './kept';
import { EXCLUDED_EVENT } from '@/lib/vanos/excluded';

/**
 * Brings this browser's kept items (kept.ts) and the account's together, with nothing to press.
 *
 * Nothing is lost when it stops half way: the agreed list is written last, and until then both
 * sides' changes are still changes against the old one.
 */
export type KeptResult = 'not-named' | 'unreachable' | 'current' | 'updated';

const BASE = 'kept:base' as const;

/** The account the gate last confirmed here (owner-sync.ts ACCOUNT_KEY). */
const account = () => localStorage.getItem('owner-sync:account') ?? '';

/** The list last agreed on with this account's store. Another account's says nothing about this one. */
async function agreed(): Promise<Items> {
    const kept = (await readDefinition(BASE))?.value as { account: string; items: Items } | undefined;
    return kept && kept.account === account() ? kept.items : {};
}

/** Whether this browser holds something the last agreed list does not. Asks no server. */
export async function keptChangedHere(): Promise<boolean> {
    const base = await agreed();
    return !sameItems(base, mineOf(base, readItems(localStorage)));
}

export async function syncKept(): Promise<KeptResult> {
    // A few times round only when other devices write at the same moment.
    for (let round = 0; round < 4; round++) {
        const r = await ownerApi<{ version: number; jsonGz: string | null }>('/api/kept');
        if (r.status === 404) return 'not-named';
        if (!r.ok || !r.data) return 'unreachable';
        let theirs: Items = {};
        try {
            if (r.data.jsonGz) theirs = JSON.parse(new TextDecoder().decode(await gunzipB64(r.data.jsonGz))) as Items;
        } catch { return 'unreachable'; }

        // An empty store is one that lost its row, not one where everything was taken away.
        const base = r.data.version === 0 ? {} : await agreed();
        const sent = mergeItems(base, mineOf(base, readItems(localStorage)), theirs);
        if (!sameItems(sent, theirs)) {
            const w = await ownerApi<{ stored: boolean }>('/api/kept', {
                method: 'POST', body: { from: r.data.version, jsonGz: await gzipB64(JSON.stringify(sent)) },
            });
            if (!w.ok || !w.data) return 'unreachable';
            if (!w.data.stored) continue;
        }
        // Read again: something may have been kept here while the requests were out. No await between
        // this read and the write, so nothing can fall between them.
        const now = readItems(localStorage);
        const mine = mineOf(base, now);
        const next = mergeItems(base, mine, sent);
        const changed = !sameItems(next, now.items);
        if (changed) writeItems(localStorage, next, now.read);
        await writeDefinition({ key: BASE, version: String(r.data.version), sha256: '', savedAt: Date.now(), value: { account: account(), items: sent } });
        if (changed && typeof window !== 'undefined') {
            window.dispatchEvent(new Event(KEPT_ARRIVED));
            window.dispatchEvent(new CustomEvent(EXCLUDED_EVENT, { detail: {} }));
        }
        return changed ? 'updated' : 'current';
    }
    return 'unreachable';
}
