import type { Graph } from '@/lib/calibration-graph/types';
import { DefinitionsMissing } from './missing';
import { readMaterial, type MaterialSource } from './port';
import { readDefinition } from './store';

/**
 * Where the calibration definitions come from: the file this person set on this device.
 *
 * `npm run build` hands out none. Only `next dev` reads the catalog in this repository, so that the
 * experiments which need it can be worked on.
 */
export const DEFINITIONS_INCLUDED = process.env.NEXT_PUBLIC_DEFINITIONS !== 'external';

export { DefinitionsMissing };

const OWN_FILE: MaterialSource<Graph> = {
    from: 'file',
    async read() {
        const kept = await readDefinition('xdf');
        return kept && { value: kept.value as Graph, edition: kept.version };
    },
};

const CATALOG: MaterialSource<Graph> = {
    from: 'included',
    async read() {
        const res = await fetch('/data/calibration-graph.json');
        if (!res.ok) throw new Error(`calibration-graph.json: HTTP ${res.status}`);
        return { value: await res.json() as Graph, edition: 'catalog' };
    },
};

/** `included` is a parameter for the check only. */
export async function loadGraph(included = DEFINITIONS_INCLUDED): Promise<Graph> {
    const found = await readMaterial([included ? CATALOG : OWN_FILE]);
    if (found.is === 'ready') return found.value;
    throw found.is === 'failed' ? found.error : new DefinitionsMissing();
}
