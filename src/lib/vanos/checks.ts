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
 *   - **proposals** — only next to what was driven: the same rpm range in a higher gear, when the
 *     full-load accelerations that reached it were too quick to be read. Never "drive faster".
 *
 * Two forms, as in §3.5:
 *
 *   - **pass** (part load, design 0.13): drive through the range with a steady pedal while the app
 *     follows a copy of the map; a cell's result is read by the separate times the car came through
 *     it, three per setting, as VE mode counts visits. Nothing is held: the opening cannot be held
 *     on the road (the owner, 2026-12-22), and until then this form was "hold the cell for about 40
 *     samples", which no recorded drive ever did (the longest stay was 1.7 s). A cell counts as
 *     reachable only where the recorded drive went through it steadily enough to be followed: the
 *     drive is replayed through the follow rules (follow.ts `replayFollow`), on the test's own grid.
 *   - **pull** (full load, RO ≥ 85 %): one gear across a 300 rpm band around the breakpoint, the
 *     angle fixed before the acceleration. It is read from the λ integrator as a range
 *     (pullRange.ts, D13), and the integrator moves only about 5 % a second: in 3rd (~490 rpm/s)
 *     and 4th (~280 rpm/s) it never catches up, and the reading says "at least" at best (D9, the
 *     July 2026 drives). So only accelerations at `maxPullRpmPerS` or slower are planned — 5th gear
 *     from about 2,200 rpm, ~180 rpm/s — and one setting needs `pullsPerSetting` of them (the map's
 *     angles count as a setting). A faster one is listed as not possible, with the gear to use.
 *
 * The estimate's own numbers are used as they are: the effect of a cell is the larger of the two
 * settings' (C2, D2) inlet gain, and a cell whose two settings disagree in sign is kept as a point
 * to MEASURE, not to write (review answer 05).
 */

import type { FillCell, VanosEstimate } from './estimate';
import type { Baseline, BaselinePoint } from './baseline';
import { type Gearing, type MapAxes, type Pull, E46_M3_SMG2 } from './drivenRegion';
import { PULL_RANGE_DEFAULTS } from './pullRange';
import { FOLLOW_DEFAULTS, inBox, inCellPlace, offsetAt, replayFollow, type FollowGrid, type FollowOptions } from './follow';
import type { Cam } from './camCommand';
import { vanosMapTarget, type VanosMap } from './vanosMaps';
import { degKwToDisplay, displayToDegKw } from './estimate';
import { VANOS_STORABLE } from '@/ported/ds2-tool/ds2';
import { CAM_CONTROLLER_DEFAULTS } from './camController';
import { WRITE_PICK } from './writePick';

export interface CheckOptions {
    /** Part load: separate visits one setting needs (passResult.ts `minVisits`). */
    passVisitsPerSetting: number;
    /** A visit is this many followable samples in a row or more (passResult.ts `minVisitSamples`). */
    minVisitSamples: number;
    /** The car's two VANOS maps, when the image is read: the copy a recorded drive is replayed
     *  against. Without them only the opening's steadiness is asked. */
    maps?: { intake: VanosMap; exhaust: VanosMap } | null;
    follow: FollowOptions;
    /** Full-load accelerations one setting needs (pullRange.ts `minPulls`). */
    pullsPerSetting: number;
    bandRpm: number;
    fullLoadRo: number;
    maxPullRpmPerS: number;
    gearing: Gearing;
    /** A grid with one line only reaches this far to each side of it. */
    nearRpm: number;
    nearRo: number;
    /** Two samples of one run further apart than this are two visits, s (drivenRegion maxGapS). */
    maxGapS: number;
    /** At or under this road speed the car stands (the controller's own `parkedMaxKmh`). A standing
     *  sample is not driving: the app does not follow there, and it gives a cell no visit. */
    parkedMaxKmh: number;
    /**
     * The highest RO row of a cam's map at which a driven cell the simulation found nothing to gain
     * in is left unmeasured (`DrivenCell.noChange`). It is the range the owner was asked about and
     * answered for (card, 2026-12-26: 「RO 0.8 以下の走った所も … 測定しますか」 → 「画面に出すが、
     * 測定しない」), not a property of the engine: above it a cell is measured whatever the file says.
     */
    noChangeMaxRo: number;
}

/** The car stood at this sample. A sample with no road speed is not taken as standing. */
export const standingAt = (p: { speed?: number | null }, o: Pick<CheckOptions, 'parkedMaxKmh'>) =>
    p.speed !== null && p.speed !== undefined && p.speed <= o.parkedMaxKmh;

export const CHECK_DEFAULTS: CheckOptions = {
    passVisitsPerSetting: 3,
    minVisitSamples: 2,
    maps: null,
    follow: FOLLOW_DEFAULTS,
    pullsPerSetting: PULL_RANGE_DEFAULTS.minPulls,
    bandRpm: 300,
    fullLoadRo: 85,
    maxPullRpmPerS: 220,
    gearing: E46_M3_SMG2,
    nearRpm: 150,
    nearRo: 2,
    maxGapS: 1.5,
    parkedMaxKmh: CAM_CONTROLLER_DEFAULTS.parkedMaxKmh,
    noChangeMaxRo: 0.8,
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
    | 'notSteady'        // part load: driven through, never steadily enough for the app to follow
    | 'noUsable'         // the cell was passed through, and TUNER kept none of it
    | 'pullsTooFast';    // full-load pulls crossed the band, every one faster than the plan allows

export interface PossibleCheck {
    cell: CellEffect;
    form: 'pass' | 'pull';
    /** pass: separate visits per setting. pull: pulls per setting, in `gear`. */
    perSetting: number;
    /** perSetting × the settings the cell visits. */
    total: number;
    /** pull only: the gear and its full-load rate. */
    gear?: number;
    rpmPerS?: number;
    /** pass only: how often the recorded driving came through the cell in a way the app could have
     *  followed, and the samples of those visits. */
    visitsSeen?: number;
    samplesSeen?: number;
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

/**
 * A point of the car's own VANOS map where the recorded driving went, steadily enough to be
 * followed, and for which the simulation has computed nothing (design D8: with no simulation, the
 * driven range is searched in small angle steps; a simulation, where there is one, gives the order
 * and the step). The test range is the driving, not the simulation's grid: the first car's daily
 * drive (2026-12-26: 1,500–2,950 rpm, RO under 3) lay wholly below a simulation computed from
 * 3,000 rpm up, and the screen showed no cell at all.
 */
export interface DrivenCell {
    cam: Cam;
    /** A breakpoint of that cam's map; RO to two decimals (the axis stores 0.4 as 0.39978). */
    rpm: number;
    ro: number;
    /** The map's own angle there, and the other cam's map at the same point, °KW. */
    car: number;
    otherCar: number;
    /** How often the recorded driving came through in a way the app could have followed. */
    visitsSeen: number;
    samplesSeen: number;
    /**
     * The drive passed here steadily, and none of it could be followed in the plan this cell is
     * measured in: a simulation's cell stands next to it, that plan leaves it at the car's angle,
     * and the cam cannot go from one to the other as fast as the engine crossed. The cell stays on
     * the screen with its passes (a simulation never takes a driven place off it) and is not
     * offered today, for the same reason as a simulation's cell that was never passed steadily.
     */
    notSteady?: true;
    /**
     * The simulation computed this place and found no air to gain by moving this cam alone, as far
     * as the test may move it (`CamAlonePoint`): less than the least gain that is written. The
     * cell stays on the screen with its passes and is never measured; the plan leaves it at the
     * car's angle (the owner, 2026-12-26: 「画面に出すが、測定しない」 — at RO 0.8 and under, 45 % of
     * the daily drive, the sixth simulation's search found at most +0.1 %). Only rows of the map up
     * to `noChangeMaxRo`.
     */
    noChange?: true;
}

/**
 * What a simulation says one cam moved alone gains at a point it computed, % (estimateV2.ts
 * `camAloneView`): the largest increase in air against the car's own angles, over that cam's angles
 * within the test's reach, the other cam at the car's map. null: not computed, which is not "no
 * change" — the proposal's angles are the car's in both cases, and only this tells them apart.
 */
export interface CamAlonePoint {
    rpm: number;
    /** The table's RO, as the file names the point. */
    ro: number;
    /** The point's RO on the VANOS maps (opening.ts). */
    mapRo: number;
    intake: number | null;
    exhaust: number | null;
}

/** What today's checks read of a simulation: its computed cells and, where the file has it, what a cam alone gains. */
export type ChecksSource = Pick<VanosEstimate, 'fill'> & { camAlone?: readonly CamAlonePoint[] };

export interface TodaysChecks {
    possible: PossibleCheck[];
    notPossible: NotPossibleCheck[];
    proposals: Proposal[];
    /** Full load at 3,300 / 3,500 / 3,700 rpm: where C2 and D2 part (design §3.4). */
    wanted: WantedPoint[];
    /** Where the driving went and the simulation has no cell (D8). Empty without the car's maps. */
    driven: DrivenCell[];
}

/** A file with no cell: a car that has no simulation still has its driving read. */
export const NO_FILL: ChecksSource = { fill: { cells: [] } };

/** The first angle a driven cell is tried at, °KW: `stepDeg` towards the larger display value, or
 *  the other way where the map cannot store that. Null when it can store neither. */
export function firstDrivenStep(cam: Cam, car: number, stepDeg: number): number | null {
    const w = VANOS_STORABLE[cam];
    const up = displayToDegKw(cam, degKwToDisplay(cam, car) + stepDeg), down = displayToDegKw(cam, degKwToDisplay(cam, car) - stepDeg);
    const ok = (a: number) => a >= w.min && a <= w.max;
    return ok(up) ? up : ok(down) ? down : null;
}

/** The three full-load points between the 3,100 and 3,900 columns where the two settings part most. */
export const WANTED_RPM = [3300, 3500, 3700] as const;

function crosses(p: Pull, lo: number, hi: number): boolean {
    return p.fullLoad !== null && p.fullLoad.startRpm <= lo && p.fullLoad.endRpm >= hi;
}

/** The nearest line of an axis, or -1 when `v` is further out than half a spacing beyond its ends. */
function gridIndex(axis: readonly number[], v: number, lone: number): number {
    if (!axis.length) return -1;
    const last = axis.length - 1;
    const below = axis.length > 1 ? (axis[1] - axis[0]) / 2 : lone;
    const above = axis.length > 1 ? (axis[last] - axis[last - 1]) / 2 : lone;
    if (v < axis[0] - below || v > axis[last] + above) return -1;
    let best = 0;
    for (let i = 1; i < axis.length; i++) if (Math.abs(axis[i] - v) < Math.abs(axis[best] - v)) best = i;
    return best;
}

interface PassCount { driven: number; steady: number; usable: number; visits: number }

/**
 * The recorded drive, counted on the test's own part-load grid (the simulation's cells), the way
 * the follow form will count it: each sample goes to the nearest grid point, and counts only where
 * the app could have been following — steady pedal, the copy within reach (`replayFollow`, once per
 * cam; a cell asks it of the cams the simulation moves there).
 */
function passCounts(points: readonly BaselinePoint[], cells: readonly FillCell[], o: CheckOptions, named: 'table' | 'map'): Map<string, PassCount> {
    // `named`: which RO the cells are named by. A simulation's are on the table's RO, a point of a
    // cam's own map on the map's (opening.ts): a sample is put on the cells' grid by the same one.
    // The car's map is always read with the map's RO.
    const y = (p: { ro: number }) => (named === 'map' ? (p as BaselinePoint).rawRo : p.ro);
    const raw = (p: { ro: number }) => (p as BaselinePoint).rawRo;
    const part = cells.filter(c => c.ro < o.fullLoadRo);
    const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
    const rpmAxis = uniq(part.map(c => c.rpm)), roAxis = uniq(part.map(c => c.ro));
    const where = (p: { rpm: number; ro: number }) => {
        if (y(p) >= o.fullLoadRo) return null;
        const col = gridIndex(rpmAxis, p.rpm, o.nearRpm), row = gridIndex(roAxis, y(p), o.nearRo);
        return row < 0 || col < 0 ? null : `${rpmAxis[col]}:${roAxis[row]}`;
    };
    const at = points.map(where);
    // The copy the test will follow: the car's map with every cell at its largest change (the last
    // stage of the plan, the hardest to follow), and each cell's own place on it (follow.ts
    // `inCellPlace`). Until 2026-12-22 the drive was replayed against the car's map alone and a
    // sample counted anywhere around its grid point: a cell standing alone among unchanged ones was
    // listed as possible, and the test then counted nothing there — its change is a narrow peak
    // the engine crosses in a second, steeper than 2 degrees a command can follow in a low gear.
    const farthest = (c: FillCell, cam: Cam) => {
        const car = displayToDegKw(cam, c.angles.stock[cam]);
        const all = [...c.angles.steps, c.angles.proposal].map(a => displayToDegKw(cam, a[cam]));
        return { car, to: all.reduce((far, a) => (Math.abs(a - car) > Math.abs(far - car) ? a : far), car) };
    };
    const moves = (c: FillCell, cam: Cam) => { const f = farthest(c, cam); return Math.abs(f.to - f.car) >= 0.75; };
    const specOf = (cam: Cam): FollowGrid | null => {
        const map = o.maps?.[cam];
        const moved = part.filter(c => moves(c, cam));
        if (!map || !moved.length) return null;
        const around = (axis: number[], own: readonly number[], pad: number, cap = Infinity) => {
            const lo = own.filter(x => x < axis[0] - 1e-6), hi = own.filter(x => x > axis.at(-1)! + 1e-6);
            return uniq([lo.length ? Math.max(...lo) : Math.max(0, axis[0] - pad), ...axis, Math.min(cap, hi.length ? Math.min(...hi) : axis.at(-1)! + pad)]);
        };
        const rpm = around(rpmAxis, map.rpm, 200), ro = around(roAxis, map.load, 10, o.fullLoadRo);
        const cells = moved.map(c => {
            const f = farthest(c, cam);
            return { rpm: c.rpm, ro: c.ro, mapRo: c.mapRo ?? c.ro, row: ro.indexOf(c.ro), col: rpm.indexOf(c.rpm), car: f.car, angles: [f.car, f.to], expected: [] };
        });
        const offsets = [0, 1].map(k => { const g = ro.map(() => rpm.map(() => 0)); if (k) for (const c of cells) g[c.row][c.col] = c.angles[1] - c.car; return g; });
        // The range the app commands in: the changed cells and one grid point around them (as followPlanFor).
        const rows = cells.map(c => c.row), cols = cells.map(c => c.col);
        const box = { rpmMin: rpm[Math.max(0, Math.min(...cols) - 1)], rpmMax: rpm[Math.min(rpm.length - 1, Math.max(...cols) + 1)],
            roMin: ro[Math.max(0, Math.min(...rows) - 1)], roMax: ro[Math.min(ro.length - 1, Math.max(...rows) + 1)] };
        return { cam, grid: { rpm, ro }, offsets, box, cells };
    };
    const specs = { intake: specOf('intake'), exhaust: specOf('exhaust') };
    const replay = (cam: Cam) => replayFollow(points, cam, {
        copyAt: p => (o.maps ? vanosMapTarget(o.maps[cam], p.rpm, raw(p)) + (specs[cam] ? offsetAt(specs[cam]!, 1, p.rpm, y(p)) : 0) : 0),
        mapAt: p => (o.maps ? vanosMapTarget(o.maps[cam], p.rpm, raw(p)) : 0),
        inside: p => !standingAt(p as BaselinePoint, o) && (specs[cam] ? inBox(specs[cam]!, p.rpm, y(p)) : where(p) !== null),
    }, o.follow).map(r => r.tracking);
    const ok = { intake: replay('intake'), exhaust: replay('exhaust') };
    const out = new Map<string, PassCount>();
    for (const c of part) {
        const key = `${c.rpm}:${c.ro}`;
        const cams = (['intake', 'exhaust'] as const).filter(cam => moves(c, cam));
        const own = cams.map(cam => ({ spec: specs[cam], cell: specs[cam]?.cells.find(x => x.rpm === c.rpm && x.ro === c.ro) }));
        const inPlace = (p: BaselinePoint) => own.every(x => !x.spec || !x.cell || inCellPlace(x.spec, x.cell, p.rpm, y(p), o.follow));
        const need = cams.length ? cams : (['intake', 'exhaust'] as const);
        const n: PassCount = { driven: 0, steady: 0, usable: 0, visits: 0 };
        let run = 0;
        let prev: BaselinePoint | null = null;
        const close = () => { if (run >= o.minVisitSamples) n.visits++; run = 0; };
        points.forEach((p, i) => {
            if (at[i] !== key) return;
            n.driven++;
            if (!need.every(cam => ok[cam][i]) || !inPlace(p)) return;
            n.steady++;
            if (p.usable) n.usable++;
            if (prev && (prev.run !== p.run || p.t - prev.t > o.maxGapS)) close();
            run++;
            prev = p;
        });
        close();
        out.set(key, n);
    }
    return out;
}

/** The farthest a simulation's cell takes `cam` from the car's angle there, °KW (0: it does not move this cam). */
function farthestMove(c: FillCell, cam: Cam): number {
    const car = displayToDegKw(cam, c.angles.stock[cam]);
    return Math.max(0, ...[...c.angles.steps, c.angles.proposal].map(a => Math.abs(displayToDegKw(cam, a[cam]) - car)));
}

/**
 * The driven cells (D8): every part-load point of a cam's map the drive's samples are nearest to,
 * counted the way the simulation's cells are (`passCounts`: the visits the app could have followed,
 * replayed against the map with each such point moved by `stepDeg`), less the map points a
 * simulation's test cell of that cam stands at (the nearest map point to it): there the simulation
 * gives the angles. Until 2026-12-26 every point inside the simulation's whole grid was left out;
 * the sixth simulation has rows down to RO 0.4 and test cells only from RO 1.4, and six tenths of
 * the first car's daily drive, below that, would have been offered by neither.
 *
 * The drive is counted twice where the simulation has cells: as the plan will follow it (the
 * simulation's points left at the car's angle, the driven ones moved), which says what today's
 * driving can measure, and with every point moved, which is the driving alone. A point that has
 * visits only the second way is listed as `notSteady`, not dropped: a file with a test cell next
 * to it took a cell with four steady passes off the screen (checked on a file shaped like the
 * sixth, 2026-12-26).
 */
function drivenOutside(points: readonly BaselinePoint[], simCells: readonly FillCell[], camAlone: readonly CamAlonePoint[], o: CheckOptions, stepDeg: number): DrivenCell[] {
    const maps = o.maps;
    if (!maps) return [];
    const sim = simCells.filter(c => c.ro < o.fullLoadRo);
    const out: DrivenCell[] = [];
    for (const cam of ['intake', 'exhaust'] as const) {
        const map = maps[cam], other = maps[cam === 'intake' ? 'exhaust' : 'intake'];
        const roAxis = map.load.filter(r => r < o.fullLoadRo);
        const simAt = new Set<string>();
        for (const c of sim) {
            if (farthestMove(c, cam) < 0.75) continue;
            // The file names the cell by the table's RO; the map point under it is by the map's.
            const col = gridIndex(map.rpm, c.rpm, o.nearRpm), r = gridIndex(roAxis, c.mapRo ?? c.ro, o.nearRo);
            if (col >= 0 && r >= 0) simAt.add(`${map.rpm[col]}:${roAxis[r]}`);
        }
        const inSim = (rpm: number, ro: number) => simAt.has(`${rpm}:${ro}`);
        // The map points the simulation computed and found nothing to gain at with this cam: every
        // point of its results nearest to the map point says so, and none is uncomputed.
        const gains = new Map<string, (number | null)[]>();
        for (const p of camAlone) {
            if (p.ro >= o.fullLoadRo) continue;
            const col = gridIndex(map.rpm, p.rpm, o.nearRpm), r = gridIndex(roAxis, p.mapRo, o.nearRo);
            if (col < 0 || r < 0) continue;
            // The map's axis holds 0.79956 for 0.8: a row is named to two decimals, as on the screen.
            if (Math.round(roAxis[r] * 100) / 100 > o.noChangeMaxRo) continue;
            const key = `${map.rpm[col]}:${roAxis[r]}`;
            gains.set(key, [...(gains.get(key) ?? []), p[cam]]);
        }
        const calmAt = new Set([...gains].filter(([, v]) => v.every(x => x !== null && x < WRITE_PICK.minAirPct)).map(([k]) => k));
        const touched = new Map<string, { rpm: number; ro: number; row: number; col: number }>();
        // A sample is at the map point its logged opening is nearest to: the DME reads this map
        // with AQ_REL, not with the RO the VE table is binned on.
        for (const p of points) {
            if (p.rawRo >= o.fullLoadRo) continue;
            const col = gridIndex(map.rpm, p.rpm, o.nearRpm), row = gridIndex(roAxis, p.rawRo, o.nearRo);
            if (col >= 0 && row >= 0) touched.set(`${map.rpm[col]}:${roAxis[row]}`, { rpm: map.rpm[col], ro: roAxis[row], row, col });
        }
        // Where the car stood idling for a visit's length: this car's idle cells. They are not
        // driving, and they are where the DME learns each cam's stop (0401 slave 0x0245B8: idle,
        // V = 0, the target within 4 degrees of the stop), so no test or write moves them.
        const idle = new Set<string>();
        {
            let run = 0, key: string | null = null, prev: BaselinePoint | null = null;
            for (const p of points) {
                const col = gridIndex(map.rpm, p.rpm, o.nearRpm), r = gridIndex(roAxis, p.rawRo, o.nearRo);
                const k = standingAt(p, o) && p.rawRo < o.fullLoadRo && col >= 0 && r >= 0 ? `${map.rpm[col]}:${roAxis[r]}` : null;
                run = k !== null && k === key && prev !== null && prev.run === p.run && p.t - prev.t <= o.maxGapS ? run + 1 : k !== null ? 1 : 0;
                if (k !== null && run >= o.minVisitSamples) idle.add(k);
                key = k; prev = p;
            }
        }
        // Every touched point stays in the count's grid (a sample goes to its nearest point); only
        // the ones outside the simulation's grid are moved, and only those are listed.
        // `asPlanned`: the points the plan leaves at the car's angle stay there (a simulation's
        // cell, and a cell with nothing to gain); otherwise every point is moved (the driving alone).
        const cellsFor = (asPlanned: boolean) => [...touched.values()].map((t): { cell: FillCell; car: number; otherCar: number; mine: boolean; calm: boolean } => {
            const car = map.values[row(map, t.ro)][t.col], otherCar = vanosMapTarget(other, t.rpm, t.ro);
            const sim = inSim(t.rpm, t.ro), still = idle.has(`${t.rpm}:${t.ro}`);
            const calm = !sim && !still && calmAt.has(`${t.rpm}:${t.ro}`);
            const to = still || (asPlanned && (sim || calm)) ? null : firstDrivenStep(cam, car, stepDeg);
            const pair = (a: number) => (cam === 'intake'
                ? { intake: degKwToDisplay('intake', a), exhaust: degKwToDisplay('exhaust', otherCar) }
                : { intake: degKwToDisplay('intake', otherCar), exhaust: degKwToDisplay('exhaust', a) });
            const stock = pair(car), moved = pair(to ?? car);
            return {
                cell: { rpm: t.rpm, ro: t.ro, table_pct: 0, angles: { stock, proposal: moved, steps: [moved] }, estimate: { proposal: {}, steps: [] }, direction: 'up', write_candidate_pct: null },
                car, otherCar, mine: !sim && !still && !calm && to !== null, calm,
            };
        });
        const cells = cellsFor(true);
        const counts = passCounts(points, cells.map(c => c.cell), o, 'map');
        const alone = simAt.size || calmAt.size ? passCounts(points, cellsFor(false).map(c => c.cell), o, 'map') : counts;
        const seen = (n: PassCount | undefined) => !!n && n.visits > 0 && n.usable > 0;
        for (const c of cells) {
            if (!c.mine && !c.calm) continue;
            const key = `${c.cell.rpm}:${c.cell.ro}`;
            const n = counts.get(key), a = alone.get(key);
            const cell = { cam, rpm: c.cell.rpm, ro: Math.round(c.cell.ro * 100) / 100, car: c.car, otherCar: c.otherCar };
            // A cell with nothing to gain is listed by the driving alone: it is a driven place.
            if (c.calm) { if (seen(a)) out.push({ ...cell, visitsSeen: a!.visits, samplesSeen: a!.steady, noChange: true }); }
            else if (seen(n)) out.push({ ...cell, visitsSeen: n!.visits, samplesSeen: n!.steady });
            else if (seen(a)) out.push({ ...cell, visitsSeen: a!.visits, samplesSeen: a!.steady, notSteady: true });
        }
    }
    // What today's driving can measure first, the most driven first: where the result comes soonest.
    const last = (c: DrivenCell) => Number(!!c.notSteady || !!c.noChange);
    return out.sort((a, b) => last(a) - last(b) || b.visitsSeen - a.visitsSeen || b.samplesSeen - a.samplesSeen);
}
const row = (map: VanosMap, ro: number) => map.load.findIndex(l => Math.abs(l - ro) < 1e-6);

/** The step a driven cell is first moved by, °KW (camController `maxStepDegNoSim`: design §3.5's
 *  "± 5° ずつ" for a step with no simulation). */
export const DRIVEN_STEP_DEG = 5;

export function todaysChecks(
    estimate: ChecksSource, baseline: Baseline, axes: MapAxes, options: Partial<CheckOptions> = {},
): TodaysChecks {
    const o: CheckOptions = { ...CHECK_DEFAULTS, ...options };
    const period = baseline.samplePeriodS;
    const pulls = baseline.region?.pulls ?? [];
    const counts = passCounts(baseline.points, estimate.fill.cells, o, 'table');

    const possible: PossibleCheck[] = [];
    const notPossible: NotPossibleCheck[] = [];
    const proposals: Proposal[] = [];

    // A point the file computed at the car's own angles and proposes no change for is a value of the
    // file, not a check: there is nothing of the simulation's to measure there. (The sixth file has
    // 25 such points under its test cells; counted as checks, the assistant said "7 cells can be
    // measured" where 4 could.) Where the car is driven there, the cells are the driving's.
    const proposesChange = estimate.fill.cells.map(c => farthestMove(c, 'intake') >= 0.75 || farthestMove(c, 'exhaust') >= 0.75);
    for (const [i, cell] of cellEffects(estimate).entries()) {
        if (!proposesChange[i]) continue;
        if (cell.ro >= o.fullLoadRo) {
            const lo = cell.rpm - o.bandRpm / 2;
            const hi = cell.rpm + o.bandRpm / 2;
            const across = pulls.filter(p => crosses(p, lo, hi));
            const ok = across.filter(p => p.fullLoad!.rpmPerS > 0 && p.fullLoad!.rpmPerS <= o.maxPullRpmPerS);
            if (ok.length && period) {
                // The slowest usable one's gear: the integrator has the most time to catch up.
                const best = ok.reduce((a, b) => (a.fullLoad!.rpmPerS <= b.fullLoad!.rpmPerS ? a : b));
                const perSetting = o.pullsPerSetting;
                possible.push({
                    cell, form: 'pull', perSetting, total: perSetting * cell.settings,
                    gear: best.gear, rpmPerS: best.fullLoad!.rpmPerS,
                });
                continue;
            }
            if (across.length) {
                const slowest = across.reduce((a, b) => (a.fullLoad!.rpmPerS <= b.fullLoad!.rpmPerS ? a : b));
                notPossible.push({ cell, reason: 'pullsTooFast', gear: slowest.gear, rpmPerS: slowest.fullLoad!.rpmPerS });
                // The lowest gear above it that is slow enough (the rate goes with the ratio squared);
                // none: the highest gear there is, which is the best the road can give.
                const r = o.gearing.ratios;
                const rate = (g: number) => slowest.fullLoad!.rpmPerS * (r[g - 1] / r[slowest.gear - 1]) ** 2;
                let next = slowest.gear + 1;
                while (next < r.length && rate(next) > o.maxPullRpmPerS) next++;
                if (next <= r.length) proposals.push({ cell, gear: next, expectedRpmPerS: rate(next) });
                continue;
            }
            notPossible.push({ cell, reason: 'notDriven' });
            continue;
        }
        // Part load: counted on the test's own grid, by the visits the app could have followed.
        // (Until 2026-12-22: kf_rf_soll's cell, or ±150 rpm and ±2 RO around a point between its
        // breakpoints, and "40 samples per setting" held in the cell.)
        const c = counts.get(`${cell.rpm}:${cell.ro}`);
        if (!c || c.driven === 0) { notPossible.push({ cell, reason: 'notDriven' }); continue; }
        if (c.visits === 0) { notPossible.push({ cell, reason: 'notSteady' }); continue; }
        if (c.usable === 0) { notPossible.push({ cell, reason: 'noUsable' }); continue; }
        const perSetting = o.passVisitsPerSetting;
        possible.push({ cell, form: 'pass', perSetting, total: perSetting * cell.settings, visitsSeen: c.visits, samplesSeen: c.steady });
    }

    // Biggest effect first; between equal effects, the one that needs less driving.
    possible.sort((a, b) => b.cell.effect - a.cell.effect || a.total - b.total);
    notPossible.sort((a, b) => b.cell.effect - a.cell.effect);

    const wanted: WantedPoint[] = WANTED_RPM.map(rpm => ({
        rpm,
        covered: pulls.some(p => crosses(p, rpm - o.bandRpm / 2, rpm + o.bandRpm / 2)
            && p.fullLoad!.rpmPerS > 0 && p.fullLoad!.rpmPerS <= o.maxPullRpmPerS),
    }));

    return { possible, notPossible, proposals, wanted, driven: drivenOutside(baseline.points, estimate.fill.cells, estimate.camAlone ?? [], o, DRIVEN_STEP_DEG) };
}
