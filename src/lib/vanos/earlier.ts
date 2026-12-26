/**
 * A simulation computed on an EARLIER table of this car, after a VANOS write (the owner's decision
 * D11, 2026-12-21).
 *
 * A VANOS write closes the session, and NEXT starts a child whose BASE is the written image. The
 * simulation was computed on the image before the write, so until 2026-12-21 it stayed behind, and
 * after the write nothing could be compared with it (verify:vanos-workflow 7.2). Now NEXT carries it
 * too (notebookEstimate.carriedEstimates), and the tabs compare against the table it was computed
 * on — the references are the stock table and the corrected table (design §2), never a moving one.
 *
 * The car's step ratios in the child are relative to the CORRECTED table: the integrator at the
 * step over the integrator on today's map. The simulation's are relative to the earlier table. The
 * write moved both the VANOS angles and kf_rf_soll at that point by the air the earlier test
 * measured, so the air on today's map over the air on the earlier one is kf_rf_soll now over then at
 * the point, times whatever the λ integrator on today's map still corrects there (`againstEarlier`).
 * A step's ratio times that is its ratio against the earlier table.
 *
 * Which earlier table: the "before the test" and "previous" snapshots the CHANGE step keeps
 * (useVanosChange). The one whose VANOS maps, put into today's image, are the maps the simulation
 * file was computed on. None of them: the tabs say they cannot compare, and compare nothing.
 */

import { checkBaseV2, type VanosEstimateV2 } from './estimateV2';
import { readRfAxes, readRfGrid, tablesFingerprint, withTables, type TablesSnapshot } from './change';
import { mapRoOf, type StepRatio } from './stepResult';
import { ONE_OPENING, readRoFactor, tableRoAt } from './opening';

/** kf_rf_soll at (rpm, the table's RO), interpolated between breakpoints as the DME does, held at the edges. */
export function rfAt(image: Uint8Array, rpm: number, ro: number): number {
    const ax = readRfAxes(image);
    const g = readRfGrid(image);
    const seg = (axis: number[], v: number): [number, number, number] => {
        if (v <= axis[0]) return [0, 0, 0];
        for (let i = 0; i < axis.length - 1; i++) if (v <= axis[i + 1]) return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])];
        return [axis.length - 1, axis.length - 1, 0];
    };
    const [c0, c1, fx] = seg(ax.rpm, rpm);
    const [r0, r1, fy] = seg(ax.ro, ro);
    return (g[r0][c0] * (1 - fx) + g[r0][c1] * fx) * (1 - fy) + (g[r1][c0] * (1 - fx) + g[r1][c1] * fx) * fy;
}

export interface EarlierTable { snap: TablesSnapshot; image: Uint8Array }

/** The snapshot whose VANOS maps are the ones the simulation was computed on, as a whole image. */
export function findEarlierTable(est: VanosEstimateV2, image: Uint8Array, snaps: readonly TablesSnapshot[]): EarlierTable | null {
    for (const snap of [...snaps].reverse()) {
        const img = withTables(image, snap);
        if (img && checkBaseV2(est, img).every(c => !c.outOfImage && c.axesMatch && c.differingBytes === 0)) return { snap, image: img };
    }
    return null;
}

/** The λ integrator on the map's own angles at a point, on one table: its mean, or null when that
 *  table was not driven there (useCamTest keeps the samples; each is tagged with its table). */
export type MapSideAt = (table: string, rpm: number, ro: number) => number | null;

/**
 * Each step's ratio against the earlier table. A step measured on it stays as it is. One measured
 * on today's table is carried over the write:
 *
 *     air(step) ÷ air(earlier map) = ratio × (kf_rf_soll now ÷ then) × (integrator on today's map ÷ on the earlier map)
 *
 * The last factor is what the write got wrong: kf_rf_soll moved by the air the earlier test
 * measured, and if the car's air moved by something else, the integrator on today's map sits off
 * 1 by the difference. Until 2026-12-21 that factor was left out, which assumed the write was exact
 * (independent review). It is taken from the map-side samples on both tables when the page still
 * has them (`viaWrite: 'measured'`); without them the step is still carried, marked `'assumed'`,
 * and the screen says so. A step measured on any other table, or not tagged, is left out.
 */
export function againstEarlier(steps: readonly StepRatio[], now: Uint8Array, earlier: Uint8Array, mapSide?: MapSideAt): StepRatio[] {
    const fpNow = tablesFingerprint(now), fpThen = tablesFingerprint(earlier);
    // kf_rf_soll is read at the table's RO of the place: the result's opening on the VANOS maps,
    // divided by the car's factor (opening.ts). A write does not change the factor.
    const f = readRoFactor(now) ?? ONE_OPENING;
    const out: StepRatio[] = [];
    for (const s of steps) {
        if (s.table === fpThen) { out.push(s); continue; }
        if (s.table !== fpNow) continue;
        if (s.ratio === null || s.rpm === null || s.ro === null) { out.push(s); continue; }
        const a = mapSide?.(fpNow, s.rpm, s.ro) ?? null;
        const b = mapSide?.(fpThen, s.rpm, s.ro) ?? null;
        const loop = a !== null && b !== null ? a / b : null;
        const tableRo = tableRoAt(f, s.rpm, mapRoOf(s) ?? s.ro);
        const k = (rfAt(now, s.rpm, tableRo) / rfAt(earlier, s.rpm, tableRo)) * (loop ?? 1);
        out.push({
            ...s, ratio: s.ratio * k, viaWrite: loop === null ? 'assumed' : 'measured',
            // A part-load result's visits are carried the same way: each is a ratio to the same reference.
            ...(s.pass ? { pass: { ...s.pass, visits: s.pass.visits.map(v => ({ ...v, ratio: v.ratio * k })) } } : {}),
        });
    }
    return out;
}

/** The steps measured on this table: what a plan on it may use. A step with no table recorded is
 *  not one of them (it could be from before a write, and its ratio would be applied twice). */
export function onTable(steps: readonly StepRatio[], image: Uint8Array): StepRatio[] {
    const fp = tablesFingerprint(image);
    return steps.filter(s => s.table === fp);
}
