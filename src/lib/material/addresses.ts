import type { Graph } from '@/lib/calibration-graph/types';
import type { EcuScaling, EcuWidth } from '@/lib/ecu-items/types';
import { scalingFor } from '@/lib/calibration/xdfMath';
import { DefinitionsMissing } from './missing';
import { INCLUDED_ADDRESSES } from './includedAddresses';

/**
 * Where each calibration item sits and how its bytes read, looked up by the name the DME's own
 * documents use.
 *
 * The code names an item and never writes its address or its scaling. Both come from the definitions this
 * device holds, so a build can leave them out, and another calibration needs another table rather
 * than another copy of the code.
 *
 * Always through a function or a getter, never into a module-level constant: in a build without the
 * definitions the table arrives after the modules have loaded.
 */

export type Axis = 'x' | 'y' | 'z';
/** One run of numbers. A table's `at` has only the address: which axis is meant decides the rest. */
export interface ItemRun { addr: number; bits?: EcuWidth; signed?: boolean; math?: string; n?: number; rows?: number; cols?: number }
/** `at` is where the item begins: its first axis, or the value itself. */
export type ItemAddresses = Partial<Record<Axis | 'at', ItemRun>>;
export type AddressTable = Record<string, ItemAddresses>;

const scalings = new Map<string, EcuScaling>();
let table = new Map<string, ItemAddresses>(Object.entries(INCLUDED_ADDRESSES));

/** The name without the note some titles carry: "kf_rf_soll (CSL Alpha-N)" is kf_rf_soll. */
const bare = (title: string) => title.split(' (')[0].trim();

type Described = { addr?: number; bits?: number; signed?: boolean; math?: string; n?: number; rows?: number; cols?: number };
function runFrom(d: Described): ItemRun | undefined {
    if (d.addr === undefined) return undefined;
    const run: ItemRun = { addr: d.addr };
    if (d.bits !== 8 && d.bits !== 16) return run;
    run.bits = d.bits;
    if (d.signed) run.signed = true;
    run.math = d.math ?? 'X';
    if (d.rows && d.cols) { run.rows = d.rows; run.cols = d.cols; }
    else if (d.n ?? d.cols) run.n = d.n ?? d.cols;
    return run;
}

export function addressesFromGraph(graph: Graph): AddressTable {
    const out: AddressTable = {};
    for (const node of graph.nodes) {
        if (node.t !== 'param') continue;
        const at = runFrom(node.axes ? { addr: node.addr } : node);
        if (!at) continue;
        const item: ItemAddresses = { at };
        for (const axis of ['x', 'y', 'z'] as const) {
            const run = node.axes?.[axis] && runFrom(node.axes[axis]!);
            if (run) item[axis] = run;
        }
        out[bare(node.name)] = item;
    }
    return out;
}

export function setAddresses(addresses: AddressTable): void {
    table = new Map(Object.entries(addresses));
    scalings.clear();
}

export const haveAddresses = () => table.size > 0;

/**
 * Throws rather than answering with a default. A wrong address still reads as a plausible number,
 * and the next step is a flash.
 */
export function runOf(name: string, axis: Axis | 'at' = 'at'): ItemRun {
    if (table.size === 0) throw new DefinitionsMissing();
    const run = table.get(name)?.[axis];
    if (run === undefined) throw new Error(`The definitions have no address for ${name}${axis === 'at' ? '' : ` (${axis})`}.`);
    return run;
}

export const addressOf = (name: string, axis: Axis | 'at' = 'at'): number => runOf(name, axis).addr;

/** How the item's raw numbers read, and back. Never a default: an unread scaling is an error. */
export function scalingOf(name: string, axis: Axis | 'at' = 'at'): EcuScaling {
    const key = `${name} ${axis}`;
    const kept = scalings.get(key);
    if (kept) return kept;
    const { bits, signed, math } = runOf(name, axis);
    const scaling = bits && math ? scalingFor(math, bits, signed ?? false) : null;
    if (!scaling) throw new Error(`The definitions have no usable scaling for ${key}.`);
    scalings.set(key, scaling);
    return scaling;
}

/**
 * An item in one line for the screen: "KF_LLS_TV · 0x9E10 · 13x10". Before this device has the definitions
 * the line is there without the address, which nothing on that screen works by.
 */
export const itemText = (name: string, axis: Axis, size: string) => [
    name,
    ...(haveAddresses() ? [`0x${addressOf(name, axis).toString(16).toUpperCase().padStart(4, '0')}`] : []),
    size,
].join(' · ');
