import type { Graph } from '@/lib/calibration-graph/types';
import type { DecompCorpus } from '@/lib/calibration-graph/decomp';
import { DefinitionsMissing } from './missing';
import { readMaterial, type MaterialOrigin, type MaterialSource } from './port';
import { readDefinition, type DefinitionKey } from './store';

/**
 * Where this build's calibration definitions come from.
 *
 * Two kinds of build come out of one source. The ordinary one still carries the catalog under
 * /data/. `npm run build:external` carries none: it reads what this account keeps for its own
 * devices, and otherwise the file this person set. The first stays the published one until the
 * second has been checked on every device in use; until then nothing here changes what it reads.
 */
export const DEFINITIONS_INCLUDED = process.env.NEXT_PUBLIC_DEFINITIONS !== 'external';

export { DefinitionsMissing };

export async function fetchIncluded<T>(name: 'graph' | 'decomp'): Promise<T> {
    const file = `calibration-${name}.json`;
    const res = await fetch(`/data/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.json() as Promise<T>;
}

/** What this device keeps: brought from the account (ownDevices.ts), or read from this person's file. */
const kept = <T>(from: MaterialOrigin, key: DefinitionKey): MaterialSource<T> => ({
    from,
    async read() {
        const found = await readDefinition(key);
        return found && { value: found.value as T, edition: found.version };
    },
});
const catalog = <T>(name: 'graph' | 'decomp'): MaterialSource<T> => ({
    from: 'included',
    read: async () => ({ value: await fetchIncluded<T>(name), edition: 'catalog' }),
});

async function first<T>(sources: MaterialSource<T>[]): Promise<T> {
    const found = await readMaterial(sources);
    if (found.is === 'ready') return found.value;
    throw found.is === 'failed' ? found.error : new DefinitionsMissing();
}

/** The account's copy first: it also has the code references, which an XDF does not. */
export const loadGraph = (included = DEFINITIONS_INCLUDED): Promise<Graph> =>
    first(included ? [catalog('graph')] : [kept('account', 'own:graph'), kept('file', 'xdf')]);

export const loadDecomp = (included = DEFINITIONS_INCLUDED): Promise<DecompCorpus> =>
    first(included ? [catalog('decomp')] : [kept('account', 'own:decomp')]);
