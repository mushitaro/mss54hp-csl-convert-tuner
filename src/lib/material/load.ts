import type { Graph } from '@/lib/calibration-graph/types';
import type { DecompCorpus } from '@/lib/calibration-graph/decomp';
import { readOwnFile } from './ownFile';
import { readDefinition } from './store';

/**
 * Where this build's calibration definitions come from.
 *
 * Two kinds of build come out of one source. The ordinary one still carries the catalog under
 * /data/. `npm run build:external` carries none: it reads what this account keeps for its own
 * devices, and otherwise the file this person set. The first stays the published one until the
 * second has been checked on every device in use; until then nothing here changes what it reads.
 */
export const DEFINITIONS_INCLUDED = process.env.NEXT_PUBLIC_DEFINITIONS !== 'external';

/** No definitions on this device. Not a fault to retry: the screen offers to set the file. */
export class DefinitionsMissing extends Error {
    constructor() { super('No calibration definitions on this device.'); this.name = 'DefinitionsMissing'; }
}

export async function fetchIncluded<T>(name: 'graph' | 'decomp'): Promise<T> {
    const file = `calibration-${name}.json`;
    const res = await fetch(`/data/${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.json() as Promise<T>;
}

/** The account's copy first: it also has the code references, which an XDF does not. */
export async function loadGraph(included = DEFINITIONS_INCLUDED): Promise<Graph> {
    if (included) return fetchIncluded<Graph>('graph');
    const own = await readDefinition('own:graph');
    if (own) return own.value as Graph;
    const file = await readOwnFile();
    if (file) return file;
    throw new DefinitionsMissing();
}

export async function loadDecomp(included = DEFINITIONS_INCLUDED): Promise<DecompCorpus> {
    if (included) return fetchIncluded<DecompCorpus>('decomp');
    const own = await readDefinition('own:decomp');
    if (own) return own.value as DecompCorpus;
    throw new DefinitionsMissing();
}
