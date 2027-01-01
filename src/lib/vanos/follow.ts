/**
 * Part load on the road: the cam follows a COPY of the car's map while the driver passes through a
 * range with a steady pedal (Motion design 0.13 §3.5, D14; the owner, 2026-12-22: 「RO を固定するの
 * 不可能だよ。だから、1 点だけをステップバイステップで試験していくのは成り立たない」).
 *
 * Nothing here needs the opening held. RO cannot be held on the road (the longest stay within
 * ±150 rpm and ±2 RO in the July 2026 drives was 1.7 s), and with a steady pedal it rises with the
 * engine speed by itself (the throttle follows pedal AND rpm). So the test is the form VE mode
 * already uses: drive through, several times, and count the separate visits to each cell.
 *
 * ## The copy
 *
 *     copy(rpm, RO) = the car's own map there  +  offset(stage, rpm, RO)
 *
 * The offset lives on the simulation file's test cells (the cell's angle at that stage minus the
 * car's angle at the cell), is bilinear between them, and is 0 at every cell that is not changed
 * and at one breakpoint outside the changed ones. So the cam does at every moment what the DME
 * would do if the stage's angles were written into the map — only one cam, the other is never
 * commanded — and outside the range the copy IS the car's map.
 *
 * ## Following
 *
 * One command per sample, never more than `stepDeg` from the last one. The app follows only while
 * the driving is steady, and lets go — hands the cam back to the DME and waits; not a stop — the
 * moment it is not:
 *
 *     engage    `engageSamples` samples in a row inside the range, each with the copy's angle
 *               within `steadyDeg` and RO within `steadyRo` of the sample before
 *     let go    outside the range · RO moved more than `steadyRo` in one sample (the pedal moved) ·
 *               the copy is more than `dropDeg` from what was sent (it cannot be followed)
 *
 * A moving pedal cannot be followed at all (measured on the July 2026 drives: within 5° on 11 % of
 * the samples while the pedal moved, 60 % while it was steady).
 *
 * The command reflects the engine of 0.4 – 0.9 s ago (a sample is 0.2 s old when it arrives and the
 * next command comes 0.43 s later), and with a steady foot the opening rises with the engine speed,
 * so the car's map itself moves the cam by several degrees a second across the steep parts. So the
 * command aims where the engine will be `leadMs` from the sample, by the rate of the last two
 * samples; what is left of the lag is measured, not assumed away:
 *
 * ## What counts
 *
 * A sample counts for a cell (the nearest point of the test's grid) when
 *
 *   - the app is following, the car says the cam is at the command, and the command has reached
 *     the copy in this stretch (the first second of a stretch is the cam travelling there);
 *   - the engine is in the cell's own place: where the copy's change, at EVERY stage of the plan, is
 *     within 30 % of the cell's own (`cellShare`; 1.5 degrees at least). The place is the same at
 *     the reference stage and at every test stage, so the two sides of a ratio are read on the same
 *     piece of the map. (Half-way to an unchanged neighbour the change is half; those samples
 *     belong to no cell.)
 *
 * Each counted sample carries the change the car MEASURED: its cam minus what its own map asks for
 * in the same sample. At the reference stage that is the lag alone, at a test stage the lag plus the
 * stage's change; the result (passResult.ts) is read over the difference of the two, the angle the
 * engine really had, not the one that was sent.
 *
 * Pure functions. The controller (camController.ts) and today's checks (checks.ts, which replays the
 * recorded drive through the same rules to say how often a cell would have counted) both use them.
 */

import { VANOS_STORABLE } from '@/ported/ds2-tool/ds2';
import type { Cam } from './camCommand';
import { mapRoAt, tableRoAt, type RoFactor } from './opening';

/** One changed cell of a follow plan: where it is, and its angle at every stage (°KW). */
export interface FollowCell {
    rpm: number;
    /** The RO the cell is named by: its test cell's own (a simulation's is the table's RO, a driven
     *  cell's the map's — opening.ts). A result says which cell it is of by this. */
    ro: number;
    /** The cell's RO on the VANOS maps (AQ_REL): where the car's map is read for it, and the point
     *  of the map a measured angle is written to. */
    mapRo: number;
    /** Its place in the spec's grid. */
    row: number;
    col: number;
    /** The car's own angle at the cell, °KW (the file's; the BIN's is checked when the plan is armed). */
    car: number;
    /** The cell's angle at stage 0, 1, 2, … (stage 0 = the car's). A cell with fewer test angles
     *  than the plan has stages stays at its last one. */
    angles: number[];
    /** What the simulation says the air does at each stage against the car's angle, %; null where
     *  the file has none. Index as `angles`; stage 0 is { min: 0, max: 0 }. */
    expected: ({ min: number; max: number } | null)[];
}

/** A grid of changes, and nothing about which RO it stands on: the caller hands `offsetAt`,
 *  `inBox`, `cellAt` and `inCellPlace` the RO the grid is in. */
export interface FollowGrid {
    cam: Cam;
    /** The test's grid: its cells' own lines, with one zero edge around it. */
    grid: { rpm: number[]; ro: number[] };
    /** offsets[stage][roIndex][rpmIndex], °KW. Stage 0 is all zero. */
    offsets: number[][][];
    /** Where the copy differs from the map, edge to edge: the app commands only inside it. */
    box: { rpmMin: number; rpmMax: number; roMin: number; roMax: number };
    cells: FollowCell[];
}

/**
 * A follow plan's grid with the RO it stands on (opening.ts). A plan of a simulation's cells is on
 * the table's RO, as the file's rows are: straight lines there, and a curve on the map's RO below
 * 2,400 rpm. A plan of driven cells is on the map's RO, where the map's points are. The controller
 * turns each sample's logged opening into the grid's with `gridRo` before it asks the grid anything.
 */
export interface FollowSpec extends FollowGrid {
    named: 'table' | 'map';
    /** The car's `kl_aq_rel_rf_fakt`. */
    roFactor: RoFactor;
}

/** A logged opening (AQ_REL, `rawLoad`) as the spec's grid reads it. */
export const gridRo = (spec: FollowSpec, rpm: number, rawLoad: number) =>
    (spec.named === 'table' ? tableRoAt(spec.roFactor, rpm, rawLoad) : rawLoad);

/** A grid RO of the spec as the opening the DME reads the VANOS maps with. */
export const mapRoOfGrid = (spec: FollowSpec, rpm: number, ro: number) =>
    (spec.named === 'table' ? mapRoAt(spec.roFactor, rpm, ro) : ro);

export interface FollowOptions {
    /** The most one command differs from the last, °KW (design §11.1: 2 degrees a command). */
    stepDeg: number;
    /** Steady: the copy's angle moved no more than this from one sample to the next, °KW… */
    steadyDeg: number;
    /** …and RO no more than this, in points. More in ONE sample while following = the pedal moved. */
    steadyRo: number;
    /** Steady samples in a row before the app starts to follow. */
    engageSamples: number;
    /** The copy this far from the command = it cannot be followed: let go. */
    dropDeg: number;
    /** The command has reached the copy once it is this near it (samples count from then on). */
    countDeg: number;
    /** A cell's place: where the copy's change, at every stage, is this near the cell's own —
     *  `cellShare` of the change, and never less than `cellDeg` (a third of the file's 5-degree
     *  step). What is left inside the place is measured and scaled out (passResult.ts). */
    cellDeg: number;
    cellShare: number;
    /** The command aims where the engine will be this long after the sample, ms. */
    leadMs: number;
    /** At or above this RO nothing is followed: full load is a fixed angle (D9, D13). */
    fullLoadRo: number;
    /** After starting to follow, the command has this many samples, plus one per `stepDeg` of the
     *  first gap, to reach the copy; else it is let go as not followable. */
    catchUpSamples: number;
    /** Two samples further apart than this are two visits, ms. */
    maxGapMs: number;
}

export const FOLLOW_DEFAULTS: FollowOptions = {
    stepDeg: 2, steadyDeg: 2, steadyRo: 5, engageSamples: 2, dropDeg: 6, countDeg: 2, cellDeg: 1.5, cellShare: 0.3, leadMs: 400,
    fullLoadRo: 85, catchUpSamples: 4, maxGapMs: 1500,
};

/** Why the app stopped following (it then waits for the next steady stretch). */
export type LetGoReason = 'outside' | 'pedal' | 'behind' | 'noSamples';

export const LET_GO_WORDS: Record<LetGoReason, string> = {
    outside: '範囲を出ました',
    pedal: 'アクセルが動きました',
    behind: 'カムが試験用マップの角度に追いつけませんでした',
    noSamples: '車からのサンプルが途切れました',
};

function bracket(axis: readonly number[], v: number): [number, number, number] {
    if (v <= axis[0]) return [0, 0, 0];
    const last = axis.length - 1;
    if (v >= axis[last]) return [last, last, 0];
    let i = 0;
    while (axis[i + 1] < v) i++;
    return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])];
}

function nearest(axis: readonly number[], v: number): number {
    let best = 0;
    for (let i = 1; i < axis.length; i++) if (Math.abs(axis[i] - v) < Math.abs(axis[best] - v)) best = i;
    return best;
}

/** The stage's offset at (rpm, RO), °KW: bilinear on the grid, 0 outside it (the edges are 0). */
export function offsetAt(spec: FollowGrid, stage: number, rpm: number, ro: number): number {
    const g = spec.offsets[stage];
    if (!g) return 0;
    const [x0, x1, fx] = bracket(spec.grid.rpm, rpm);
    const [y0, y1, fy] = bracket(spec.grid.ro, ro);
    const a = g[y0][x0] + (g[y0][x1] - g[y0][x0]) * fx;
    const b = g[y1][x0] + (g[y1][x1] - g[y1][x0]) * fx;
    return a + (b - a) * fy;
}

export function inBox(spec: FollowGrid, rpm: number, ro: number, o: Pick<FollowOptions, 'fullLoadRo'> = FOLLOW_DEFAULTS): boolean {
    const b = spec.box;
    return rpm >= b.rpmMin && rpm <= b.rpmMax && ro >= b.roMin && ro <= b.roMax && ro < o.fullLoadRo;
}

/** The changed cell the engine is nearest to on the test's grid, or null (an unchanged grid point,
 *  or outside the range). */
export function cellAt(spec: FollowGrid, rpm: number, ro: number): FollowCell | null {
    if (!inBox(spec, rpm, ro)) return null;
    const col = nearest(spec.grid.rpm, rpm);
    const row = nearest(spec.grid.ro, ro);
    return spec.cells.find(c => c.row === row && c.col === col) ?? null;
}

/** Whether the engine is in the cell's own place (see "What counts"): the same place at every stage. */
export function inCellPlace(spec: FollowGrid, cell: FollowCell, rpm: number, ro: number, o: Pick<FollowOptions, 'cellDeg' | 'cellShare'> = FOLLOW_DEFAULTS): boolean {
    for (let k = 1; k < spec.offsets.length; k++) {
        const own = spec.offsets[k][cell.row][cell.col];
        if (Math.abs(offsetAt(spec, k, rpm, ro) - own) > Math.max(o.cellDeg, o.cellShare * Math.abs(own))) return false;
    }
    return true;
}

/** The cell's angle at a stage (a cell with fewer angles stays at its last). */
export function cellAngle(cell: FollowCell, stage: number): number {
    return cell.angles[Math.min(stage, cell.angles.length - 1)];
}

/** The angle the copy asks for, as it can be commanded: whole degrees, inside what the map can store. */
export function commandable(cam: Cam, copy: number): number {
    const w = VANOS_STORABLE[cam];
    return Math.min(w.max, Math.max(w.min, Math.round(copy)));
}

/** The next command: towards the copy, no more than `stepDeg` from the last one. */
export function nextCommand(cam: Cam, sent: number, copy: number, o: Pick<FollowOptions, 'stepDeg'> = FOLLOW_DEFAULTS): number {
    const want = commandable(cam, copy);
    const d = want - Math.round(sent);
    return Math.round(sent) + Math.sign(d) * Math.min(Math.abs(d), o.stepDeg);
}

/** What one sample says, as the rules read it. */
export interface FollowPoint { rpm: number; ro: number; copy: number; inside: boolean }

/** Steady from the sample before to this one (the engage rule's one step). */
export function steadyStep(prev: FollowPoint | null, cur: FollowPoint, o: Pick<FollowOptions, 'steadyDeg' | 'steadyRo'> = FOLLOW_DEFAULTS): boolean {
    return !!prev && prev.inside && cur.inside && Math.abs(cur.copy - prev.copy) <= o.steadyDeg && Math.abs(cur.ro - prev.ro) <= o.steadyRo;
}

/**
 * Whether to stop following at this sample. `caughtUp` is false from the start of an engagement (or
 * a new stage) until the command has first reached the copy: the first gap is the stage's own
 * offset, which is not "cannot be followed" — but it has to close within `sinceSamples`.
 */
export function letGoReason(
    prev: FollowPoint | null, cur: FollowPoint, sent: number,
    track: { caughtUp: boolean; samples: number; allowed: number },
    o: Pick<FollowOptions, 'steadyRo' | 'dropDeg'> = FOLLOW_DEFAULTS,
): LetGoReason | null {
    if (!cur.inside) return 'outside';
    if (prev && Math.abs(cur.ro - prev.ro) > o.steadyRo) return 'pedal';
    if (track.caughtUp ? Math.abs(cur.copy - sent) > o.dropDeg : track.samples > track.allowed) return 'behind';
    return null;
}

/** How many samples a command may take to reach the copy from a first gap of `gapDeg`. */
export function catchUpAllowance(gapDeg: number, o: Pick<FollowOptions, 'stepDeg' | 'catchUpSamples'> = FOLLOW_DEFAULTS): number {
    return Math.ceil(Math.abs(gapDeg) / o.stepDeg) + o.catchUpSamples;
}

// ── Replaying a recorded drive ───────────────────────────────────────────────────────────────────

export interface ReplaySample { t: number; rpm: number; ro: number; run?: number }

export interface ReplayOut {
    /** The app would have been following at this sample… */
    following: boolean;
    /** …and the command had reached the copy in this stretch (what a counted sample needs). */
    tracking: boolean;
}

/**
 * A recorded drive through the rules above, as if the app had followed the copy `copyAt` gives:
 * for each sample, whether the app would have been following and tracking. The cam is taken to be
 * where it was last commanded, and a let-go costs `releaseSamples` before the next steady stretch
 * can start. Used by today's checks: a cell counts as reachable only when the driving passed
 * through it steadily enough to be followed. `copyAt` is the copy the test will follow (the map with
 * the test's largest changes on it), `mapAt` the car's own map, where the cam is when the app starts.
 */
export function replayFollow(
    samples: readonly ReplaySample[], cam: Cam,
    f: { copyAt(s: ReplaySample): number | null; inside(s: ReplaySample): boolean; mapAt?(s: ReplaySample): number | null },
    opts: Partial<FollowOptions> & { releaseSamples?: number } = {},
): ReplayOut[] {
    const o = { ...FOLLOW_DEFAULTS, ...opts };
    const release = opts.releaseSamples ?? 2;
    const out: ReplayOut[] = [];
    let prev: FollowPoint | null = null;
    let prevS: ReplaySample | null = null;
    let steady = 0, wait = 0;
    let sent: number | null = null;
    let track = { caughtUp: false, samples: 0, allowed: 0 };
    for (const s of samples) {
        const copy = f.copyAt(s);
        const brokenRun = !prevS || prevS.run !== s.run || (s.t - prevS.t) * 1000 > o.maxGapMs || s.t < prevS.t;
        prevS = s;
        if (copy === null || brokenRun) {
            prev = copy === null ? null : { rpm: s.rpm, ro: s.ro, copy, inside: f.inside(s) };
            steady = 0; sent = null; wait = 0;
            out.push({ following: false, tracking: false });
            continue;
        }
        const cur: FollowPoint = { rpm: s.rpm, ro: s.ro, copy, inside: f.inside(s) };
        let following = false, tracking = false;
        if (sent !== null) {
            track.samples++;
            if (Math.abs(copy - sent) <= o.countDeg) track.caughtUp = true;
            const why = letGoReason(prev, cur, sent, track, o);
            if (why) { sent = null; wait = release; steady = 0; }
            else {
                following = true;
                tracking = track.caughtUp;
                sent = nextCommand(cam, sent, copy, o);
            }
        } else if (wait > 0) {
            wait--;
        } else {
            steady = steadyStep(prev, cur, o) ? steady + 1 : 0;
            if (steady >= o.engageSamples) {
                // The cam starts where the DME has it: on the map (`mapAt`; the copy itself when the
                // replay follows the map alone).
                const from = f.mapAt?.(s) ?? copy;
                sent = nextCommand(cam, from, copy, o);
                track = { caughtUp: false, samples: 0, allowed: catchUpAllowance(copy - from, o) };
                steady = 0;
            }
        }
        prev = cur;
        out.push({ following, tracking });
    }
    return out;
}
