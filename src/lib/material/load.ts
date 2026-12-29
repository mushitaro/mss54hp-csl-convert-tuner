import type { Graph } from '@/lib/calibration-graph/types';
import { DefinitionsMissing } from './missing';
import { readOwnFile } from './ownFile';

/**
 * Where the calibration definitions come from: the file this person set on this device.
 *
 * `npm run build` hands out none. Only `next dev` reads the catalog in this repository, so that the
 * experiments which need it can be worked on.
 */
export const DEFINITIONS_INCLUDED = process.env.NEXT_PUBLIC_DEFINITIONS !== 'external';

export { DefinitionsMissing };

export async function loadGraph(): Promise<Graph> {
    if (!DEFINITIONS_INCLUDED) {
        const file = await readOwnFile();
        if (!file) throw new DefinitionsMissing();
        return file;
    }
    const res = await fetch('/data/calibration-graph.json');
    if (!res.ok) throw new Error(`calibration-graph.json: HTTP ${res.status}`);
    return res.json() as Promise<Graph>;
}
