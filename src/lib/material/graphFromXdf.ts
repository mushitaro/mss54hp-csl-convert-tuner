import type { Axis, Category, Graph, GraphNode } from '@/lib/calibration-graph/types';
import { childOf, childrenOf, parseXml, textOf, type XmlNode } from './xml';

/**
 * A TunerPro definition for the 0401 calibration, read into the shape the CALIBRATION tab and the
 * binary engine already use.
 *
 * It yields the parameters and nothing else: no functions, no RAM, no references between them. Those
 * come from a disassembly, and an XDF has none. Everything that reads the graph already copes with a
 * parameter that has no edges, so a definition-only graph opens the same tree, the same values and
 * the same edits with an empty LOGIC view.
 *
 * Two conventions of the file are easy to read wrongly:
 *
 *  - `<CATEGORY index>` is hex and `<CATEGORYMEM category>` is decimal and one greater.
 *  - A 64 KB partial holds both processors, so an address below 0x8000 is the slave's.
 *
 * Written against the file format, and checked field by field against the catalog this app has
 * shipped (`verify:material`).
 */

const SLAVE_LIMIT = 0x8000;

export class DefinitionError extends Error {
    constructor(message: string) { super(message); this.name = 'DefinitionError'; }
}

function int(value: string | undefined): number | undefined {
    if (value === undefined || value.trim() === '') return undefined;
    const n = Number(value);
    if (!Number.isInteger(n)) throw new DefinitionError(`not a whole number: ${JSON.stringify(value)}`);
    return n;
}

/** What an element says about its bytes. Bit 0 of the type flags is the sign. */
function bytesOf(node: XmlNode): { addr?: number; bits: number; signed: boolean; rows?: number; cols?: number } {
    const a = childOf(node, 'EMBEDDEDDATA')?.attrs ?? {};
    return {
        addr: int(a.mmedaddress),
        bits: int(a.mmedelementsizebits) || 16,
        signed: ((int(a.mmedtypeflags) ?? 0) & 1) !== 0,
        rows: int(a.mmedrowcount) || undefined,
        cols: int(a.mmedcolcount) || undefined,
    };
}

const mathOf = (node: XmlNode): string => childOf(node, 'MATH')?.attrs.equation || 'X';

function axisOf(node: XmlNode): Axis {
    const data = bytesOf(node);
    const axis: Axis = { id: node.attrs.id ?? '?', bits: data.bits, signed: data.signed };
    if (data.addr !== undefined) axis.addr = data.addr;
    const units = textOf(node, 'units');
    if (units) axis.units = units;
    axis.math = mathOf(node);
    if (data.rows) axis.rows = data.rows;
    if (data.cols) axis.cols = data.cols;
    const count = textOf(node, 'indexcount');
    if (count && /^\d+$/.test(count) && Number(count) > 0) axis.n = Number(count);
    const labels = childrenOf(node, 'LABEL').map(l => l.attrs.value ?? '');
    if (labels.length) axis.labels = labels;
    return axis;
}

const KINDS: Readonly<Record<string, NonNullable<GraphNode['kind']>>> = {
    XDFCONSTANT: 'constant', XDFFUNCTION: 'curve', XDFTABLE: 'map',
};

/** `NAME (explanation)` must also answer to `NAME`, which is how the factory's documents write it. */
const baseName = (name: string): string => name.split(' (')[0].trim();

function paramOf(node: XmlNode, kind: NonNullable<GraphNode['kind']>): GraphNode {
    const uid = node.attrs.uniqueid ?? '';
    const name = textOf(node, 'title') ?? `unnamed_${uid}`;
    const cats = new Set<number>();
    for (const mem of childrenOf(node, 'CATEGORYMEM')) {
        const oneBased = int(mem.attrs.category);
        if (oneBased !== undefined) cats.add(oneBased - 1);
    }

    const out: GraphNode = {
        id: '', t: 'param', name, kind,
        // The author's own convention: lower case for a name he gave, upper case for one a source gives.
        conf: /^\p{Lu}/u.test(name) ? 'documented' : 'derived',
        cats: [...cats].sort((a, b) => a - b),
    };

    let addr: number | undefined;
    let units: string | null = null;
    if (kind === 'constant') {
        const data = bytesOf(node);
        addr = data.addr;
        units = textOf(node, 'units');
        out.math = mathOf(node);
        out.bits = data.bits;
        if (data.signed) out.signed = true;
        if (addr === undefined) out.error = 'no address';
    } else {
        const axes: Record<string, Axis> = {};
        for (const a of childrenOf(node, 'XDFAXIS')) {
            const axis = axisOf(a);
            axes[axis.id] = axis;
        }
        out.axes = axes;
        // The block starts at its lowest axis; that is the item's identity, not where its values are.
        const addrs = Object.values(axes).flatMap(a => (a.addr === undefined ? [] : [a.addr]));
        if (addrs.length) addr = Math.min(...addrs);
        units = (axes.z ?? axes.y)?.units ?? null;
    }
    if (units) out.units = units;
    if (addr !== undefined) {
        out.addr = addr;
        out.bank = addr < SLAVE_LIMIT ? 'slave' : 'master';
    }
    out.id = addr === undefined ? `p:${uid}` : `p:${addr.toString(16).padStart(5, '0')}`;

    // The first line of a description repeats the name and address.
    const text = textOf(node, 'description');
    const cut = text?.indexOf('\n') ?? -1;
    const prose = text && cut >= 0 ? text.slice(cut + 1).trim() : '';
    if (prose) out.desc = { en: prose };
    return out;
}

function categoriesOf(header: XmlNode): Category[] {
    return childrenOf(header, 'CATEGORY').map(c => {
        const id = Number.parseInt(c.attrs.index ?? '', 16);
        if (!Number.isInteger(id)) throw new DefinitionError(`category without an index: ${c.attrs.name ?? '?'}`);
        const name = c.attrs.name ?? '';
        // "German (English)"; a name without the second half is the same in both.
        const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(name);
        return { id, de: (m ? m[1] : name).trim(), en: (m ? m[2] : name).trim(), ja: null };
    }).sort((a, b) => a.id - b.id);
}

export function graphFromXdf(source: string): Graph {
    // Some editors save the file with a byte-order mark, which is not part of the document.
    const root = parseXml(source.replace(/^\uFEFF/, ''));
    if (root.tag !== 'XDFFORMAT') throw new DefinitionError(`the root element is <${root.tag}>, not <XDFFORMAT>`);
    const header = childOf(root, 'XDFHEADER');
    if (!header) throw new DefinitionError('no <XDFHEADER>');

    const base = childOf(header, 'BASEOFFSET')?.attrs;
    // The app reads the 64 KB partial, where an address is the position in the file.
    if (int(base?.offset)) throw new DefinitionError('the definition is offset, so it is not for the 64 KB partial');

    const byId = new Map<string, GraphNode>();
    const nameIndex: Record<string, string> = {};
    for (const node of root.children) {
        const kind = KINDS[node.tag];
        if (!kind) continue;
        const p = paramOf(node, kind);
        if (byId.has(p.id)) throw new DefinitionError(`${p.name} and ${byId.get(p.id)!.name} share one address`);
        byId.set(p.id, p);
        nameIndex[p.name] ??= p.id;
        nameIndex[baseName(p.name)] ??= p.id;
    }
    const nodes = [...byId.values()];
    if (!nodes.length) throw new DefinitionError('no parameters in the definition');

    const perBank = (bank: 'master' | 'slave') => nodes.filter(n => n.bank === bank).length;
    return {
        meta: {
            docBase: '', xdf: textOf(header, 'deftitle') ?? '', xdfVersion: textOf(header, 'fileversion') ?? '', ghidra: {},
            coverage: {
                params: nodes.length, paramsWithCodeReference: 0, paramsWithCodeReferencePct: 0,
                paramsPerBank: { master: perBank('master'), slave: perBank('slave') }, paramsWithCodeReferencePerBank: {},
                paramsInFunktionsrahmen: 0, paramsInFunktionsrahmenPct: 0, functions: 0, namedFunctions: 0, ramSymbols: 0,
                frPages: 0, densePagesExcludedFromBlocks: 0, namesOnlyInDocuments: 0, signalsMatchingRamSymbols: 0,
                edgesByOrigin: {}, edgesByKind: {}, ghidraTargetsWithNoNode: 0,
            },
        },
        categories: categoriesOf(header), frDocs: [], nodes, edges: [], nameIndex, glossary: {},
    };
}
