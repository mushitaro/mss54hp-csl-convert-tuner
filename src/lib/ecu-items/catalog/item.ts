import type {
    EcuAxisDef, EcuCategory, EcuConstantDef, EcuCurveDef, EcuMapDef, EcuNumericDef, EcuProse, EcuScaling, EcuSeriesDef,
} from '../types';
import { runOf, scalingOf, type Axis } from '@/lib/material/addresses';

/**
 * One catalog item: what we wrote about it here, and where it sits and how it reads from the
 * definitions this device holds. Every field that comes from the definitions is a getter, because
 * the catalog is built when the page loads and the definitions can arrive after that.
 */

/** Where we read an item differently from the definitions. Each use says why, next to it. */
interface Reads { scaling?: EcuScaling; signed?: boolean }

interface About { category: EcuCategory; label: string; description: EcuProse }
interface AxisWords { units: string; label: string; reads?: Reads }
interface ValueWords { units: string; reads?: Reads }

/** Copies the getters themselves. A spread would read them now. */
function join<A extends object, B extends object>(a: A, b: B): A & B {
    return Object.defineProperties(a, Object.getOwnPropertyDescriptors(b)) as A & B;
}

function numeric(name: string, axis: Axis | 'at', units: string, reads: Reads = {}): EcuNumericDef {
    return {
        units,
        get address() { return runOf(name, axis).addr; },
        get bits() {
            const { bits } = runOf(name, axis);
            if (!bits) throw new Error(`The definitions do not say how wide ${name} (${axis}) is.`);
            return bits;
        },
        get signed() { return reads.signed ?? runOf(name, axis).signed ?? false; },
        get scaling() { return reads.scaling ?? scalingOf(name, axis); },
    };
}

function count(name: string, axis: Axis | 'at', field: 'n' | 'rows' | 'cols'): number {
    const value = runOf(name, axis)[field];
    if (!value) throw new Error(`The definitions do not say how many ${field} ${name} (${axis}) has.`);
    return value;
}

const run = (name: string, axis: Axis, { units, reads }: ValueWords) =>
    join(numeric(name, axis, units, reads), { get n() { return count(name, axis, 'n'); } });

const axisOf = (name: string, axis: Axis, words: AxisWords): EcuAxisDef =>
    join({ label: words.label }, run(name, axis, words));

const place = (name: string, axis: Axis | 'at' = 'at') => ({
    get address() { return runOf(name, axis).addr; },
    get bank() { return runOf(name, axis).addr < 0x8000 ? 'slave' as const : 'master' as const; },
});

export function constant(symbol: string, { units, reads, ...about }: About & ValueWords): EcuConstantDef {
    return join({ kind: 'constant' as const, symbol, ...about }, join(numeric(symbol, 'at', units, reads), place(symbol)));
}

export function curve(symbol: string, { x, values, ...about }: About & { x: AxisWords; values: ValueWords }): EcuCurveDef {
    return join({
        kind: 'curve' as const, symbol, ...about, x: axisOf(symbol, 'x', x), values: run(symbol, 'y', values),
    }, place(symbol));
}

export function map(
    symbol: string, { x, y, values, ...about }: About & { x: AxisWords; y: AxisWords; values: ValueWords },
): EcuMapDef {
    return join({
        kind: 'map' as const, symbol, ...about, x: axisOf(symbol, 'x', x), y: axisOf(symbol, 'y', y),
        values: join(numeric(symbol, 'z', values.units, values.reads), {
            get rows() { return count(symbol, 'z', 'rows'); },
            get cols() { return count(symbol, 'z', 'cols'); },
        }),
    }, place(symbol));
}

/**
 * `first` names the first value. The definitions hold these runs as a curve over a counter, or as one
 * constant per gear, so the length is ours: one value for each name.
 */
export function series(
    first: string,
    { symbol = first, axis, values, indexNames, ...about }:
        About & { symbol?: string; axis?: Axis; indexLabel: string; indexNames: string[]; values: ValueWords },
): EcuSeriesDef {
    return join({
        kind: 'series' as const, symbol, ...about, indexNames,
        values: join(numeric(first, axis ?? 'at', values.units, values.reads), { n: indexNames.length }),
    }, place(first, axis));
}
