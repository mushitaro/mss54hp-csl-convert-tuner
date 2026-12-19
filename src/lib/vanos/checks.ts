/**
 * VANOS step 0 — what can be checked with the way this driver drove (Motion design §3.4).
 *
 * The estimate file says where moving a cam changes the filling (`fill.cells`). The drives say where
 * the engine went and how. This puts the two together, cell by cell:
 *
 *   - **possible** — the drives reached the cell in a way the cam test can use. For each, the form
 *     of the test and how many passes or pulls one setting needs at the way this driver drives.
 *   - **not possible** — the estimate says the angle matters, the drives did not get there usably.
 *     Each with its reason. Nothing here is written to the car.
 *   - **proposals** — only next to what was driven: the same rpm range in the next gear up, when the
 *     pulls that reached it were too quick to hold an angle across. Never "drive faster".
 *
 * Two forms, as in §3.5:
 *
 *   - **hold** (part load): stay in the cell while the angle moves a few degrees. One setting needs
 *     about 40 VE-usable samples; at this driver's VE-usable samples per pass, that is N passes.
 *   - **pull** (full load, RO ≥ 85 %): one gear across a 300 rpm band around the breakpoint, the
 *     angle fixed before the pull. One setting needs 6 samples in the band; a pull at r rpm/s gives
 *     300 / (r × sample period) of them. Pulls faster than `maxPullRpmPerS` are left out of the plan
 *     (3rd gear's ~490 rpm/s in the design): the angle cannot be put back before the band ends.
 *
 * The estimate's own numbers are used as they are: the effect of a cell is the larger of the two
 * settings' (C2, D2) inlet gain, and a cell whose two settings disagree in sign is kept as a point
 * to MEASURE, not to write (review answer 05).
 */

import type { FillCell, VanosEstimate } from './estimate';
import type { Baseline, BaselineCell } from './baseline';
import { nearestIndex, type Gearing, type MapAxes, type Pull, E46_M3_SMG2 } from './drivenRegion';

export interface CheckOptions {
    partLoadSamplesPerSetting: number;
    pullSamplesPerBand: number;
    bandRpm: number;
    fullLoadRo: number;
    maxPullRpmPerS: number;
    gearing: Gearing;
}

export const CHECK_DEFAULTS: CheckOptions = {
    partLoadSamplesPerSetting: 40,
    pullSamplesPerBand: 6,
    bandRpm: 300,
    fullLoadRo: 85,
    maxPullRpmPerS: 450,
    gearing: E46_M3_SMG2,
};

/** The estimate's word on one cell, reduced to what ordering and labelling need. */
export interface CellEffect {
    rpm: number;
    ro: number;
    /** Inlet gain of each setting, %, or null where the file has none. */
    c2: number | null;
    d2: number | null;
    /** The larger magnitude of the two, %. */
    effect: number;
    direction: FillCell['direction'];
    /** C2 and D2 disagree in sign: measure, do not write. */
    measureOnly: boolean;
    /** Distinct angle settings the test would visit (the steps plus stock). */
    settings: number;
}

interface FillEstimate {
    proposal?: { C2?: { inlet_gain_pct?: number }; D2?: { inlet_gain_pct?: number } };
}

export function cellEffects(estimate: Pick<VanosEstimate, 'fill'>): CellEffect[] {
    return estimate.fill.cells.map(c => {
        const e = (c as FillCell & { estimate?: FillEstimate }).estimate?.proposal;
        const c2 = typeof e?.C2?.inlet_gain_pct === 'number' ? e.C2.inlet_gain_pct : null;
        const d2 = typeof e?.D2?.inlet_gain_pct === 'number' ? e.D2.inlet_gain_pct : null;
        const effect = Math.max(Math.abs(c2 ?? 0), Math.abs(d2 ?? 0));
        const keys = new Set(c.angles.steps.map(s => `${s.intake}/${s.exhaust}`));
        keys.add(`${c.angles.stock.intake}/${c.angles.stock.exhaust}`);
        return {
            rpm: c.rpm, ro: c.ro, c2, d2, effect, direction: c.direction,
            measureOnly: c.direction === 'split' || (c2 !== null && d2 !== null && Math.sign(c2) !== Math.sign(d2) && c2 !== 0 && d2 !== 0),
            settings: keys.size,
        };
    });
}

export type NotPossibleReason =
    | 'notDriven'        // no sample in the cell, or no full-load pull across the band
    | 'noUsable'         // the cell was passed through, and TUNER kept none of it
    | 'pullsTooFast'     // full-load pulls crossed the band, every one faster than the plan allows
    | 'offAxis';         // the cell is not on this binary's kf_rf_soll breakpoints

export interface PossibleCheck {
    cell: CellEffect;
    form: 'hold' | 'pull';
    /** hold: passes per setting. pull: pulls per setting, in `gear`. */
    perSetting: number;
    /** perSetting × the settings the cell visits. */
    total: number;
    /** pull only: the gear and its full-load rate. */
    gear?: number;
    rpmPerS?: number;
    /** hold only: VE-usable samples per pass seen so far, and the longest stay, s. */
    usablePerPass?: number;
    longestStayS?: number;
}

export interface NotPossibleCheck {
    cell: CellEffect;
    reason: NotPossibleReason;
    /** pullsTooFast: the gear the pulls were in and their slowest rate. */
    gear?: number;
    rpmPerS?: number;
}

export interface Proposal {
    cell: CellEffect;
    /** Drive the same rpm band in this gear. */
    gear: number;
    /** The full-load rate that gear would give, scaled from the measured one by the ratio squared. */
    expectedRpmPerS: number;
}

export interface WantedPoint {
    rpm: number;
    /** A usable full-load pull crossed this rpm (± half a band). */
    covered: boolean;
}

export interface TodaysChecks {
    possible: PossibleCheck[];
    notPossible: NotPossibleCheck[];
    proposals: Proposal[];
    /** Full load at 3,300 / 3,500 / 3,700 rpm: where C2 and D2 part (design §3.4). */
    wanted: WantedPoint[];
}

/** The three full-load points between the 3,100 and 3,900 columns where the two settings part most. */
export const WANTED_RPM = [3300, 3500, 3700] as const;

function crosses(p: Pull, lo: number, hi: number): boolean {
    return p.fullLoad !== null && p.fullLoad.startRpm <= lo && p.fullLoad.endRpm >= hi;
}

export function todaysChecks(
    estimate: Pick<VanosEstimate, 'fill'>, baseline: Baseline, axes: MapAxes, options: Partial<CheckOptions> = {},
): TodaysChecks {
    const o: CheckOptions = { ...CHECK_DEFAULTS, ...options };
    const period = baseline.samplePeriodS;
    const pulls = baseline.region?.pulls ?? [];
    const byCell = new Map<string, BaselineCell>();
    for (const c of baseline.cells) byCell.set(`${c.row}:${c.col}`, c);

    const possible: PossibleCheck[] = [];
    const notPossible: NotPossibleCheck[] = [];
    const proposals: Proposal[] = [];

    for (const cell of cellEffects(estimate)) {
        const row = nearestIndex(axes.ro, cell.ro);
        const col = nearestIndex(axes.rpm, cell.rpm);
        // The file's cells are on breakpoints; a cell that is not on this binary's is another table.
        if (row < 0 || col < 0 || Math.abs(axes.rpm[col] - cell.rpm) > 1 || Math.abs(axes.ro[row] - cell.ro) > 0.02) {
            notPossible.push({ cell, reason: 'offAxis' });
            continue;
        }
        if (cell.ro >= o.fullLoadRo) {
            const lo = cell.rpm - o.bandRpm / 2;
            const hi = cell.rpm + o.bandRpm / 2;
            const across = pulls.filter(p => crosses(p, lo, hi));
            const ok = across.filter(p => p.fullLoad!.rpmPerS > 0 && p.fullLoad!.rpmPerS <= o.maxPullRpmPerS);
            if (ok.length && period) {
                // The slowest usable pull's gear: the most samples per band, so the fewest pulls.
                const best = ok.reduce((a, b) => (a.fullLoad!.rpmPerS <= b.fullLoad!.rpmPerS ? a : b));
                const perPull = o.bandRpm / (best.fullLoad!.rpmPerS * period);
                const perSetting = Math.ceil(o.pullSamplesPerBand / perPull);
                possible.push({
                    cell, form: 'pull', perSetting, total: perSetting * cell.settings,
                    gear: best.gear, rpmPerS: best.fullLoad!.rpmPerS,
                });
                continue;
            }
            if (across.length) {
                const slowest = across.reduce((a, b) => (a.fullLoad!.rpmPerS <= b.fullLoad!.rpmPerS ? a : b));
                notPossible.push({ cell, reason: 'pullsTooFast', gear: slowest.gear, rpmPerS: slowest.fullLoad!.rpmPerS });
                const next = slowest.gear + 1;
                if (next <= o.gearing.ratios.length) {
                    const r = o.gearing.ratios;
                    proposals.push({ cell, gear: next, expectedRpmPerS: slowest.fullLoad!.rpmPerS * (r[next - 1] / r[slowest.gear - 1]) ** 2 });
                }
                continue;
            }
            notPossible.push({ cell, reason: 'notDriven' });
            continue;
        }
        const c = byCell.get(`${row}:${col}`);
        if (!c || c.samples === 0) { notPossible.push({ cell, reason: 'notDriven' }); continue; }
        if (c.usable === 0) { notPossible.push({ cell, reason: 'noUsable' }); continue; }
        const usablePerPass = c.usable / Math.max(1, c.passes);
        const perSetting = Math.ceil(o.partLoadSamplesPerSetting / usablePerPass);
        possible.push({
            cell, form: 'hold', perSetting, total: perSetting * cell.settings,
            usablePerPass, longestStayS: c.longestStayS,
        });
    }

    // Biggest effect first; between equal effects, the one that needs less driving.
    possible.sort((a, b) => b.cell.effect - a.cell.effect || a.total - b.total);
    notPossible.sort((a, b) => b.cell.effect - a.cell.effect);

    const wanted: WantedPoint[] = WANTED_RPM.map(rpm => ({
        rpm,
        covered: pulls.some(p => crosses(p, rpm - o.bandRpm / 2, rpm + o.bandRpm / 2)
            && p.fullLoad!.rpmPerS > 0 && p.fullLoad!.rpmPerS <= o.maxPullRpmPerS),
    }));

    return { possible, notPossible, proposals, wanted };
}
