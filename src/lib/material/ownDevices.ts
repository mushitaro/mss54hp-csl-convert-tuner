import { gunzipB64, gzipB64 } from '@/lib/session-sync/owner-sync';
import { ownerApi } from '@/lib/session-sync/ownerApi';
import { DEFINITIONS_INCLUDED, fetchIncluded } from './load';
import { sha256Hex } from './ownFile';
import { readDefinition, writeDefinition } from './store';

/**
 * One account's definitions, the same on every device it is signed in on, with nothing to press.
 *
 * Runs when the gate says who is signed in. A device that has an older copy, or none, takes the
 * stored one and keeps it for when there is no signal. While builds still carry the catalog, the
 * first device to open such a build also puts it in the store, so the devices are ready before the
 * catalog leaves the build.
 *
 * Accounts not named on the server get a 404 to the first question, and nothing else is sent.
 */

/** Raise when the catalog under /data/ is replaced: a higher number replaces the stored copy. */
export const DEFINITIONS_REVISION = 1;

const PARTS = ['graph', 'decomp'] as const;

interface StoredPart { part: string; revision: number; sha256: string }

export type OwnDevicesResult = 'not-named' | 'unreachable' | 'current' | 'updated';

async function send(part: (typeof PARTS)[number]): Promise<boolean> {
    let value: unknown;
    // The code listing is not in every build; the catalog alone is worth sending.
    try { value = await fetchIncluded(part); } catch { return false; }
    const text = JSON.stringify(value);
    const r = await ownerApi<{ stored: boolean }>('/api/definitions', {
        method: 'POST',
        body: {
            part, revision: DEFINITIONS_REVISION,
            sha256: await sha256Hex(new TextEncoder().encode(text)), jsonGz: await gzipB64(text),
        },
    });
    return r.ok;
}

async function take(part: (typeof PARTS)[number], stored: StoredPart): Promise<boolean> {
    const key = `own:${part}` as const;
    const here = await readDefinition(key);
    if (here && Number(here.version) >= stored.revision) return false;
    const r = await ownerApi<StoredPart & { jsonGz: string }>(`/api/definitions?part=${part}`);
    if (!r.ok || !r.data) throw new Error('unreachable');
    const bytes = await gunzipB64(r.data.jsonGz);
    // A copy cut short must not take the place of a whole one: these are the addresses a flash uses.
    if (await sha256Hex(bytes) !== r.data.sha256) throw new Error('damaged');
    await writeDefinition({
        key, version: String(r.data.revision), sha256: r.data.sha256, savedAt: Date.now(),
        value: JSON.parse(new TextDecoder().decode(bytes)),
    });
    return true;
}

export async function syncOwnDevices(included = DEFINITIONS_INCLUDED): Promise<OwnDevicesResult> {
    const list = () => ownerApi<{ parts: StoredPart[] }>('/api/definitions');
    let r = await list();
    if (r.status === 404) return 'not-named';
    if (!r.ok || !r.data) return 'unreachable';
    try {
        if (included) {
            const have = new Map(r.data.parts.map(p => [p.part, p.revision]));
            let sent = false;
            for (const part of PARTS) {
                if ((have.get(part) ?? 0) < DEFINITIONS_REVISION) sent = await send(part) || sent;
            }
            if (sent) r = await list();
            if (!r.ok || !r.data) return 'unreachable';
        }
        let changed = false;
        for (const part of PARTS) {
            const stored = r.data.parts.find(p => p.part === part);
            if (stored) changed = await take(part, stored) || changed;
        }
        return changed ? 'updated' : 'current';
    } catch {
        return 'unreachable';
    }
}
