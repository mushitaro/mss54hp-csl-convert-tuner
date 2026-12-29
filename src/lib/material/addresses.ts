import type { Graph } from '@/lib/calibration-graph/types';
import { DefinitionsMissing } from './missing';
import { INCLUDED_ADDRESSES } from './includedAddresses';

/**
 * Where each calibration item sits, looked up by the name the DME's own documents use.
 *
 * The code names an item and never writes its address. The number comes from the definitions this
 * device holds, so a build can leave them out, and another calibration needs another table rather
 * than another copy of the code.
 *
 * Always through a function or a getter, never into a module-level constant: in a build without the
 * definitions the table arrives after the modules have loaded.
 */

export type Axis = 'x' | 'y' | 'z';
/** `at` is where the item begins: its first axis, or the value itself. */
export type ItemAddresses = Partial<Record<Axis | 'at', number>>;
export type AddressTable = Record<string, ItemAddresses>;

let table = new Map<string, ItemAddresses>(Object.entries(INCLUDED_ADDRESSES));

/** The name without the note some titles carry: "kf_rf_soll (CSL Alpha-N)" is kf_rf_soll. */
const bare = (title: string) => title.split(' (')[0].trim();

export function addressesFromGraph(graph: Graph): AddressTable {
    const out: AddressTable = {};
    for (const node of graph.nodes) {
        if (node.t !== 'param' || node.addr === undefined) continue;
        const item: ItemAddresses = { at: node.addr };
        for (const axis of ['x', 'y', 'z'] as const) {
            const address = node.axes?.[axis]?.addr;
            if (address !== undefined) item[axis] = address;
        }
        out[bare(node.name)] = item;
    }
    return out;
}

export function setAddresses(addresses: AddressTable): void {
    table = new Map(Object.entries(addresses));
}

export const haveAddresses = () => table.size > 0;

/**
 * Throws rather than answering with a default. A wrong address still reads as a plausible number,
 * and the next step is a flash.
 */
export function addressOf(name: string, axis: Axis | 'at' = 'at'): number {
    if (table.size === 0) throw new DefinitionsMissing();
    const address = table.get(name)?.[axis];
    if (address === undefined) throw new Error(`The definitions have no address for ${name}${axis === 'at' ? '' : ` (${axis})`}.`);
    return address;
}

/** For text on the screen: "0x9E10". */
export const addressText = (name: string, axis?: Axis) =>
    `0x${addressOf(name, axis).toString(16).toUpperCase().padStart(4, '0')}`;
