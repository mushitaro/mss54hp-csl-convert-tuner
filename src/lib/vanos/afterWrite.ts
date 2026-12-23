/**
 * What the last VANOS write did to the air, read from ordinary driving after it (Motion design
 * §3.9.5; the owner's flow of 2026-12-23: 「空気量は、シミュレーションで平均 3.5 %、実測で 3.2 % 増えました」).
 *
 * The write changed VANOS cells and gave kf_rf_soll the measured air ratio of each. Driving after
 * the write corrects kf_rf_soll again from the λ integrator (the VE correction of the record, the
 * TUNED map). At a written cell's own point:
 *
 *     air change after the write = corrected kf_rf_soll ÷ kf_rf_soll before the write − 1
 *
 * It is a number only where the record after the write corrected that kf_rf_soll cell; a cell the
 * driving did not reach has none, and is not filled in from what the write assumed. Pure.
 */
import { readRfAxes, readRfGrid, readVanosAxes } from './change';
import { readVanosMap } from './vanosMaps';

type Cam = 'intake' | 'exhaust';

export interface WrittenCell {
    cam: Cam;
    /** The point of the VANOS map the write changed. */
    rpm: number;
    ro: number;
    /** The angle before and after, °KW. */
    from: number;
    to: number;
    /** Measured after the write, %; null where the driving since has not corrected that cell. */
    airPct: number | null;
    /** The simulation's air change for that change of angle there, %; null when it has none. */
    simPct: number | null;
}

export interface AfterWrite {
    cells: WrittenCell[];
    /** Over the cells that have both numbers, so the two means are of the same cells. Null with none. */
    meanAirPct: number | null;
    meanSimPct: number | null;
    /** How many cells the means are of. */
    compared: number;
}

const nearest = (axis: readonly number[], v: number) => axis.reduce((best, a, i) => (Math.abs(a - v) < Math.abs(axis[best] - v) ? i : best), 0);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * @param before     the image with the three tables as they were before the write (change.ts `withTables`
 *                   of the write's "one before")
 * @param now        the image the car holds now
 * @param corrected  kf_rf_soll as the record after the write corrects it (same grid as `readRfGrid`),
 *                   and which cells that record really corrected; null with no such record
 * @param simPct     the simulation's air change for a cam going `from` → `to` at a point, %
 */
export function afterWriteResult(
    before: Uint8Array,
    now: Uint8Array,
    corrected: { grid: number[][]; measured: (row: number, col: number) => boolean } | null,
    simPct: (cam: Cam, rpm: number, ro: number, from: number, to: number) => number | null,
): AfterWrite {
    const rfAx = readRfAxes(now);
    const rfBefore = readRfGrid(before);
    const cells: WrittenCell[] = [];
    for (const cam of ['intake', 'exhaust'] as const) {
        const a = readVanosMap(before, cam), b = readVanosMap(now, cam);
        if (!a || !b) continue;
        const ax = readVanosAxes(now, cam);
        // A write that moved the axes re-laid the whole map: its cells are not one cell's change.
        if (ax.rpm.some((v, i) => v !== a.rpm[i]) || ax.ro.some((v, i) => Math.abs(v - a.load[i]) > 1e-9)) continue;
        b.values.forEach((line, row) => line.forEach((to, col) => {
            const from = a.values[row][col];
            if (to === from) return;
            const rpm = ax.rpm[col], ro = ax.ro[row];
            const r = nearest(rfAx.ro, ro), c = nearest(rfAx.rpm, rpm);
            const was = rfBefore[r]?.[c];
            const air = corrected && corrected.measured(r, c) && was > 0 ? (corrected.grid[r][c] / was - 1) * 100 : null;
            cells.push({ cam, rpm, ro, from, to, airPct: air, simPct: simPct(cam, rpm, ro, from, to) });
        }));
    }
    const both = cells.filter(c => c.airPct !== null && c.simPct !== null);
    return { cells, meanAirPct: mean(both.map(c => c.airPct!)), meanSimPct: mean(both.map(c => c.simPct!)), compared: both.length };
}
