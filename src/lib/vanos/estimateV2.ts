/**
 * The VANOS estimate, version 2 and on — a calculated VANOS map proposal for this car, the step-1
 * test that checks it, and what the calculation says about both — read here.
 *
 * Version 1 (estimate.ts) carries the proposal on the car's own breakpoints and a fill value for
 * every cell it moves. Version 2 is the shape every later calculation is written in (OpenWAM
 * `Source/LightVE/estimate/vanos_estimate.py`, one script for every LightVE experiment): the
 * proposal may sit on breakpoints the car does not have (the third one moves the intake map's
 * 7,000 rpm column to 3,500 rpm). Those breakpoints are written: the page offers them to CHANGE
 * (`proposalAxes`), which rebuilds the table on them and writes axes and values together, checked
 * byte for byte (owner, 2026-12-18: 「軸を変えろってオーナーのおれが言ってるんだから変えろよ」). The
 * angles themselves still reach a write only through the cam test and CHANGE, cell by cell, with the
 * air the car measured; `writable` is what the calculation says of itself, shown with its reason.
 *
 * It is computed from a TUNER session's car image and arrives in that session's notebook
 * (notebookEstimate.ts), so the tab never asks for a file. The schema is vendored byte for byte from
 * OpenWAM (`vanos_estimate.v2.schema.json`); `verify:vanos-study` fails the day the copies differ.
 *
 * The test is generated on the PC from the calculation's own runs: for each cell, one cam goes from
 * the car's angle to each angle tried and back, the other stays on the car's map, and every tried
 * step carries the range the runs give for it.
 */

import schema from './vanos_estimate.v2.schema.json';
import { validate, type JsonSchema } from './jsonSchema';
import { checkTable, displayToDegKw, type Cam, type FillCell, type TableBytes, type TableCheck } from './estimate';
import { CAM_CONTROLLER_DEFAULTS, type CamControllerOptions, type CamStep, type CamPlan } from './camController';
import type { CamAlonePoint, NotPossibleReason, TodaysChecks } from './checks';
import type { StepRatio } from './stepResult';
import type { FollowCell, FollowSpec } from './follow';
import { mapRoAt, openingsOf, type RoFactor } from './opening';
import { roRaw } from './vanosMaps';

export const ESTIMATE_V2_SCHEMA_ID = 'vanos-estimate/2';

export interface Map16 { x_axis: number[]; y_axis: number[]; values: number[][] }

export interface CamMaps {
    car: Map16;
    /** The car's map read at the proposal's breakpoints, as the DME would interpolate it. */
    car_on_proposal_axis: Map16;
    proposal: Map16;
    axis_removed: number[];
    axis_added: number[];
}

export interface Expected {
    min_pct: number;
    max_pct: number;
    how: string;
    by: { setting: string; reverse_flow: number; pct: number }[];
}

export interface TestStep {
    angle_display: number;
    role: 'reference' | 'test';
    expected: Expected | null;
    not_computed_because?: string;
}

export interface TestCell {
    rpm: number;
    /** A file's cell: the table's RO (kf_rf_soll's row). A driven cell: the map's RO. `openingsOf`
     *  gives both for either (opening.ts). */
    ro: number;
    cam: Cam;
    hold_ro_min: number;
    hold: string;
    car_angles: { intake: number; exhaust: number };
    steps: TestStep[];
    /** Not in the file: a cell the app made from the car's own driving, where the simulation has
     *  none (drivenCells.ts, design D8). Its steps carry no simulated value. */
    source?: 'driving';
    /** A driven cell whose search has ended in both directions. */
    searched?: boolean;
    /** A driven cell today's driving cannot measure: a simulation's cell beside it stays at the
     *  car's angle in the plan (checks.ts `DrivenCell.notSteady`). Listed, not offered. */
    notSteady?: boolean;
    /** A driven cell the simulation computed and found no air to gain in by moving this cam
     *  (checks.ts `DrivenCell.noChange`). Listed with its passes, never measured. */
    noChange?: boolean;
    /** A driven cell: angles measured earlier in the search that `steps` (the next plan) does not
     *  pass through. Shown with the results; never planned from. */
    tried?: TestStep[];
}

export interface ResultRow {
    setting: string;
    reverse_flow: number;
    ro: number;
    base_pct: (number | null)[];
    compare_gain_pct: (number | null)[] | null;
    proposal_gain_pct: (number | null)[];
    proposal_angles: [number, number][];
    /**
     * Since 2026-12-26, where the file has it: per cam and rpm, the most air (%, against the car's
     * own angles) the simulation found with only that cam moved, up to 15° either way from the
     * car's map in steps of 5° or finer; null where that was not all computed. It is what tells
     * "computed, and the cam changes nothing here" from "not computed": the proposal's angles are
     * the car's in both cases (`camAloneView`).
     */
    cam_alone_gain_pct?: { intake: (number | null)[]; exhaust: (number | null)[] };
}

export interface SessionLink {
    id: string;
    seq: number;
    label: string;
    status: 'draft' | 'archived';
    car_image_sha256: string;
    car_image_source: 'stored' | 'flash' | 'base';
    attach: 'this' | 'next';
    to: { id: string; seq: number };
    why: string;
}

export interface VanosEstimateV2 {
    schema: typeof ESTIMATE_V2_SCHEMA_ID;
    identity: {
        version: number;
        made: string;
        previous: { version: number; file: string; sha256: string } | null;
        title: string;
        asked: string;
        request: { file: string; sha256: string };
        sources: { file: string; sha256: string }[];
        exporter: { file: string; sha256: string };
        code: { file: string; sha256: string }[];
        kernel: { exe: string; sha256: string };
        settings: Record<string, string>;
        common_args: string;
        /** Absent only in version 2, made before an estimate had to come from a session's BIN. */
        session?: SessionLink;
    };
    writable: boolean;
    not_writable_because: string | null;
    base: {
        vanos_source: { file: string; sha256: string };
        tables: { KF_EVAN1_SOLL: TableBytes; KF_AVAN1_SOLL: TableBytes; kf_rf_soll?: TableBytes };
    };
    maps: { intake: CamMaps; exhaust: CamMaps };
    compare: { label: string; intake: Map16; exhaust: Map16 } | null;
    results: { meaning: string; rpm: number[]; rows: ResultRow[] };
    test: { what: string; move_max_ro: number; cells: TestCell[] };
    missing_runs: unknown[];
    limits: string[];
}

/**
 * What a part-load plan and the test's screens read of a simulation: its test cells, the grid its
 * results stand on, and the car's breakpoints around. A simulation file is one; so is what the
 * car's own driving gives where no simulation reaches (drivenCells.ts `drivenSource`).
 */
export interface TestSource {
    /** The car's `kl_aq_rel_rf_fakt`: how a cell's RO is read on the VANOS maps (opening.ts). */
    roFactor: RoFactor;
    test: { move_max_ro: number; cells: TestCell[] };
    results: { rpm: number[]; rows: { ro: number }[] };
    maps: Record<Cam, { car: { x_axis: number[]; y_axis: number[] } }>;
}

export type V2Parse = { ok: true; estimate: VanosEstimateV2 } | { ok: false; errors: string[] };

const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export function parseEstimateV2(text: string): V2Parse {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch (e) {
        return { ok: false, errors: [`not JSON: ${(e as Error).message}`] };
    }
    const errors = validate(value, schema as JsonSchema);
    if (errors.length) return { ok: false, errors };
    const s = value as VanosEstimateV2;
    // What the schema cannot say: a map's breakpoints rise, and the breakpoints it claims to add or
    // drop are the difference between the car's axis and the proposal's.
    for (const cam of ['intake', 'exhaust'] as const) {
        const m = s.maps[cam];
        for (const [name, t] of [['car', m.car], ['car_on_proposal_axis', m.car_on_proposal_axis], ['proposal', m.proposal]] as const) {
            for (let i = 1; i < 16; i++) {
                if (!(t.x_axis[i] > t.x_axis[i - 1])) return { ok: false, errors: [`/maps/${cam}/${name}/x_axis: not increasing at ${i}`] };
            }
        }
        const added = m.proposal.x_axis.filter(x => !m.car.x_axis.includes(x));
        const removed = m.car.x_axis.filter(x => !m.proposal.x_axis.includes(x));
        if (!same(added, m.axis_added) || !same(removed, m.axis_removed)) {
            return { ok: false, errors: [`/maps/${cam}: axis_added / axis_removed do not match the two axes`] };
        }
        if (!same(m.car_on_proposal_axis.x_axis, m.proposal.x_axis)) {
            return { ok: false, errors: [`/maps/${cam}/car_on_proposal_axis: not on the proposal's breakpoints`] };
        }
    }
    return { ok: true, estimate: s };
}

/** The two VANOS tables the estimate was computed on, against an image (the byte check v1 gets). */
export function checkBaseV2(est: VanosEstimateV2, image: Uint8Array): TableCheck[] {
    return [checkTable('KF_EVAN1_SOLL', est.base.tables.KF_EVAN1_SOLL, image),
        checkTable('KF_AVAN1_SOLL', est.base.tables.KF_AVAN1_SOLL, image)];
}

/** True when a proposal's rpm axis is not the car's: the write then rebuilds the map on it. */
export function axisChanges(est: VanosEstimateV2): boolean {
    return (['intake', 'exhaust'] as const).some(c => est.maps[c].axis_added.length > 0 || est.maps[c].axis_removed.length > 0);
}

/** What the calculation says of itself. Other breakpoints no longer stop a write (owner, 2026-12-18). */
export function estimateMayWrite(est: VanosEstimateV2): boolean {
    return est.writable;
}

/**
 * The breakpoints the proposal puts each map on, as CHANGE takes them (raw u16 as stored), with a
 * line that says what moves. Null when both maps keep the car's breakpoints.
 */
export function proposalAxes(est: VanosEstimateV2): { axes: { cam: Cam; x?: number[]; y?: number[]; why: string }[]; label: string } | null {
    const axes: { cam: Cam; x?: number[]; y?: number[]; why: string }[] = [];
    const said: string[] = [];
    const v = est.identity.version;
    for (const cam of ['intake', 'exhaust'] as const) {
        const m = est.maps[cam];
        const xMoved = !same(m.proposal.x_axis, m.car.x_axis);
        const yMoved = !same(m.proposal.y_axis.map(roRaw), m.car.y_axis.map(roRaw));
        if (!xMoved && !yMoved) continue;
        axes.push({
            cam, why: `シミュレーション第 ${v} 版の軸`,
            ...(xMoved ? { x: m.proposal.x_axis.map(Math.round) } : {}),
            ...(yMoved ? { y: m.proposal.y_axis.map(roRaw) } : {}),
        });
        const out = m.axis_removed.map(r => `${r.toLocaleString('en-US')} rpm`).join('、');
        const inn = m.axis_added.map(r => `${r.toLocaleString('en-US')} rpm`).join('、');
        said.push(`${JA[cam]}の回転数の軸${out ? `から ${out} を外し` : ''}${inn ? `、${inn} を入れる` : ''}${yMoved ? '（開度の軸も変わる）' : ''}`);
    }
    return axes.length ? { axes, label: `シミュレーション第 ${v} 版の軸：${said.join('。')}` } : null;
}

const JA: Record<Cam, string> = { intake: '吸気', exhaust: '排気' };

/**
 * One cell of the test as a step-1 plan (CAM TEST): the cell's cam only, in °KW, the other left on
 * the map for every step (a cam that never moves needs no hand-back).
 *
 * Every step of a plan carries the value the desk computed for that angle (design §3.5: "the
 * simulation of a step is what the desk computed with that step's angle"). A step of the file that
 * the limits `arm` holds a plan to do not allow is left out and named in `leftOut`, and so is every
 * test step after it up to the next reference — nothing is put in its place: a value drawn between
 * two computed ones is not a simulation (tried and taken out the same day, 2026-12-21, the owner's
 * correction). The desk is asked for a file whose steps are inside the limits.
 *
 *   - further than `windowDeg` from the car's own angle, or simulated above `maxTotalPct`: the design's
 *     "write up to there, match, then go on";
 *   - a change of more than `maxStepPct` from the step before: the desk has to compute an angle in
 *     between.
 */
export function planFor(est: VanosEstimateV2, cell: TestCell, limits: Pick<CamControllerOptions, 'windowDeg' | 'maxStepPct' | 'maxTotalPct'> = CAM_CONTROLLER_DEFAULTS): CamPlan {
    const cam = cell.cam;
    const mapKw = displayToDegKw(cam, cell.car_angles[cam]);
    const where = `${cell.rpm.toLocaleString('en-US')} rpm · RO ${cell.ro} · ${JA[cam]}`;
    const pc = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
    const steps: CamStep[] = [];
    const leftOut: string[] = [];
    let prev = { min: 0, max: 0 };
    let cut = false;      // a test step was left out: the ones after it, up to the next reference, go too
    for (const st of cell.steps) {
        const kw = displayToDegKw(cam, st.angle_display);
        const pct = st.expected ? { min: st.expected.min_pct, max: st.expected.max_pct } : st.role === 'reference' ? { min: 0, max: 0 } : null;
        if (st.role === 'reference') cut = false;
        else if (cut) { leftOut.push(`${where} ${st.angle_display}：前のステップを外したので、このステップも入れていません。`); continue; }
        if (Math.abs(kw - mapKw) > limits.windowDeg) {
            leftOut.push(`${where} ${st.angle_display}：車のマップの角度から ${limits.windowDeg} 度より離れています。そこまでの角度を書いて合わせてから、続きを試します。`);
            cut = true; continue;
        }
        if (pct && pct.max > limits.maxTotalPct) {
            leftOut.push(`${where} ${st.angle_display}：シミュレーションでは空気量が最大 ${pc(pct.max)} % 増えます。表を変えずに試すのは +${limits.maxTotalPct} % までです。そこまでの角度を書いて合わせてから、続きを試します。`);
            cut = true; continue;
        }
        if (pct && st.role === 'test') {
            const change = Math.max(Math.abs(pct.max - prev.max), Math.abs(pct.min - prev.min));
            if (change > limits.maxStepPct) {
                leftOut.push(`${where} ${st.angle_display}：シミュレーションでは前のステップから空気量が ${pc(change)} % 変わります。一度に動かすのは ${limits.maxStepPct} % までです。間の角度のステップを、PC の計算に出してもらう必要があります。`);
                cut = true; continue;
            }
        }
        // The same angle twice in a row is one step (every test step between two references left out).
        if (!steps.length || steps.at(-1)![cam] !== kw) {
            steps.push({
                n: steps.length + 1, intake: cam === 'intake' ? kw : null, exhaust: cam === 'exhaust' ? kw : null,
                moveMaxRo: est.test.move_max_ro, at: { rpm: cell.rpm, ro: cell.ro }, expectedPct: pct,
                label: `${where} ${st.angle_display}${st.role === 'reference' ? '（基準）' : ''}`,
            });
        }
        if (pct) prev = pct;
    }
    return { kind: 'drive', steps, ...(leftOut.length ? { leftOut } : {}) };
}

type PlanLimits = Pick<CamControllerOptions, 'windowDeg' | 'maxStepPct' | 'maxTotalPct'>;

/** A breakpoint and the name it goes by are one place when they are this close: a driven cell is named
 *  to two decimals (2.4), the BIN stores 2.3987. The maps' own rows are 0.25 RO apart at the least. */
const SAME_LINE = 0.01;

/**
 * One breakpoint outside `v` on an axis, or `fallback` when the axis has none there. The breakpoint
 * `v` itself is named by is not outside it: taken as the next one (4.8004 above 4.8, 2.3987 under 2.4),
 * it ended the range on the cell's own line, and a car driven on that side of it got no command.
 */
const outside = (axis: readonly number[], v: number, side: -1 | 1, fallback: number) => {
    const xs = side < 0 ? axis.filter(x => x < v - SAME_LINE) : axis.filter(x => x > v + SAME_LINE);
    return xs.length ? (side < 0 ? Math.max(...xs) : Math.min(...xs)) : fallback;
};

/**
 * Part load as one plan per cam (design 0.13 §3.5, D14): every part-load test cell of `cam` that
 * today's driving reaches, as a copy of the car's map the app follows while the driver passes
 * through the range with a steady pedal (follow.ts). Nothing in it asks for the opening to be held.
 *
 *   stage 0      the car's own map (the reference), first and last
 *   stage k      every cell at its k-th test angle of the file — 5 degrees a stage, as the desk
 *                made them; a cell with fewer angles stays at its last one
 *
 * The angles and the simulated air are the file's, cell by cell; the app makes neither. A cell's
 * angle the limits do not allow is left out with the ones after it, and named (`leftOut`), as
 * `planFor` does. The grid is the simulation's results grid at part load with one of the car's
 * breakpoints around it, so the offset is 0 at every cell that is not changed and outside.
 *
 * `referenceOnly` gives the first road run: the same range, no angle changed.
 * `carMap` gives the angle of the car's own map at a point (°KW), for a car whose VANOS map is no
 * longer the one the file was computed on.
 */
export function followPlanFor(
    est: TestSource, cam: Cam, offered: readonly TestCell[],
    opts: { limits?: PlanLimits; referenceOnly?: boolean; fullLoadRo?: number; carMap?: (rpm: number, ro: number) => number | null | undefined } = {},
): CamPlan {
    const limits = opts.limits ?? CAM_CONTROLLER_DEFAULTS;
    const fullLoadRo = opts.fullLoadRo ?? TEST_MATCH.fullLoadRo;
    const pc = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
    const leftOut: string[] = [];
    // The grid's RO (opening.ts): a simulation's cells stand on the table's RO, where the file's
    // rows are straight lines; driven cells on the map's, where the map's points are. A plan holds
    // one kind (drivenCells.ts `planGroup`); were both handed in, each is put by its own place.
    const mine = offered.filter(c => c.cam === cam && c.ro < fullLoadRo);
    const named: FollowSpec['named'] = mine.length && mine.every(c => c.source === 'driving') ? 'map' : 'table';
    // A driven cell stands on the map's row it is named after, not a hundredth beside it.
    const rowOf = (ro: number) => est.maps[cam].car.y_axis.find(y => Math.abs(y - ro) <= SAME_LINE) ?? ro;
    const onGrid = (c: Pick<TestCell, 'rpm' | 'ro' | 'source'>) => { const o = openingsOf(est.roFactor, c); return named === 'map' ? rowOf(o.mapRo) : o.tableRo; };
    type Draft = Omit<FollowCell, 'row' | 'col'> & { gridRo: number };
    const drafts: Draft[] = [];
    for (const cell of mine) {
        // What the changes are measured from is the angle the car's own map gives at the cell NOW
        // (`carMap`). Until a VANOS write that is the file's `car_angles`; after one, the file's test
        // angles stay what they are (they are what the desk computed), and a cell written to one of
        // them has no change left at that stage: it is on the car's map there, a reference.
        const mapRo = openingsOf(est.roFactor, cell).mapRo;
        const mapKw = opts.carMap?.(cell.rpm, mapRo) ?? displayToDegKw(cam, cell.car_angles[cam]);
        const where = `${cell.rpm.toLocaleString('en-US')} rpm · RO ${cell.ro} · ${JA[cam]}`;
        const d: Draft = { rpm: cell.rpm, ro: cell.ro, mapRo, gridRo: onGrid(cell), car: mapKw, angles: [mapKw], expected: [{ min: 0, max: 0 }] };
        let prev = { min: 0, max: 0 };
        let seenTest = false;
        for (const st of cell.steps) {
            if (st.role === 'reference') { if (seenTest) break; continue; }
            seenTest = true;
            const kw = displayToDegKw(cam, st.angle_display);
            const pct = st.expected ? { min: st.expected.min_pct, max: st.expected.max_pct } : null;
            if (Math.abs(kw - mapKw) > limits.windowDeg + 0.05) {
                leftOut.push(`${where} ${st.angle_display}：車のマップの角度から ${limits.windowDeg} 度より離れています。そこまでの角度を書いて合わせてから、続きを試します。`);
                break;
            }
            if (pct && pct.max > limits.maxTotalPct) {
                leftOut.push(`${where} ${st.angle_display}：シミュレーションでは空気量が最大 ${pc(pct.max)} % 増えます。表を変えずに試すのは +${limits.maxTotalPct} % までです。そこまでの角度を書いて合わせてから、続きを試します。`);
                break;
            }
            if (pct) {
                const change = Math.max(Math.abs(pct.max - prev.max), Math.abs(pct.min - prev.min));
                if (change > limits.maxStepPct) {
                    leftOut.push(`${where} ${st.angle_display}：シミュレーションでは前のステップから空気量が ${pc(change)} % 変わります。一度に動かすのは ${limits.maxStepPct} % までです。間の角度のステップを、PC の計算に出してもらう必要があります。`);
                    break;
                }
                prev = pct;
            }
            d.angles.push(kw);
            d.expected.push(pct);
        }
        if (d.angles.length > 1 || opts.referenceOnly) drafts.push(d);
    }

    // The grid: the cells' own points, the lines that stay at the car's angle between them, and
    // one breakpoint around.
    //   a simulation's plan   the file's results grid at part load (its rows are the table's RO);
    //   a driven plan         the points of the cam's map under the test's other cells of this cam:
    //                         the driven ones that are not measured now, and the simulation's
    //                         (the map point nearest to each, as today's checks count the drive).
    // Until 2026-12-27 a driven plan took the file's rows too, read as the map's RO. A row of the
    // file and a row of the map that are one place (0.39 and 0.4, 0.81 and 0.8) were then two
    // lines a hundredth apart, the second at the car's angle, and a driven cell there kept half its
    // place; below 2,400 rpm a file's row is not at that RO of the map at all.
    const uniq = (xs: number[]) => [...new Set(xs.map(x => Math.round(x * 1000) / 1000))].sort((a, b) => a - b);
    const car = est.maps[cam].car;
    const still = named === 'map' ? est.test.cells.filter(c => c.cam === cam && c.ro < fullLoadRo && !mine.includes(c)) : [];
    const nearestOf = (axis: readonly number[], v: number) => axis.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), axis[0]);
    const mapRows = car.y_axis.filter(y => y < fullLoadRo);
    const lines = named === 'map'
        ? { rpm: still.map(c => nearestOf(car.x_axis, c.rpm)), ro: mapRows.length ? still.map(c => nearestOf(mapRows, onGrid(c))) : [] }
        : { rpm: est.results.rpm, ro: est.results.rows.map(r => r.ro).filter(r => r < fullLoadRo) };
    const rpm0 = uniq([...lines.rpm, ...drafts.map(d => d.rpm)]);
    const ro0 = uniq([...lines.ro, ...drafts.map(d => d.gridRo)]);
    const rpm = rpm0.length ? uniq([outside(car.x_axis, rpm0[0], -1, Math.max(0, rpm0[0] - 200)), ...rpm0, outside(car.x_axis, rpm0.at(-1)!, 1, rpm0.at(-1)! + 200)]) : [];
    const ro = ro0.length ? uniq([outside(car.y_axis, ro0[0], -1, Math.max(0, ro0[0] / 2)), ...ro0, Math.min(fullLoadRo, outside(car.y_axis, ro0.at(-1)!, 1, ro0.at(-1)! + 10))]) : [];
    const at = (axis: number[], v: number) => axis.findIndex(x => Math.abs(x - v) < 1e-3);
    const cells: FollowCell[] = drafts.map(({ gridRo, ...d }) => ({ ...d, row: at(ro, gridRo), col: at(rpm, d.rpm) }));
    // Every stage's change is in the spec even when the plan only follows the car's map (the first
    // road run): a cell's place is the same at every stage (follow.ts), so a visit counted there
    // is a reference visit for the stages that come later.
    const stages = Math.max(0, ...cells.map(c => c.angles.length - 1));
    const offsets = Array.from({ length: stages + 1 }, (_, k) => {
        const g = ro.map(() => rpm.map(() => 0));
        for (const c of cells) g[c.row][c.col] = c.angles[Math.min(k, c.angles.length - 1)] - c.car;
        return g;
    });
    const rows = cells.map(c => c.row), cols = cells.map(c => c.col);
    const box = cells.length
        ? { rpmMin: rpm[Math.max(0, Math.min(...cols) - 1)], rpmMax: rpm[Math.min(rpm.length - 1, Math.max(...cols) + 1)],
            roMin: ro[Math.max(0, Math.min(...rows) - 1)], roMax: ro[Math.min(ro.length - 1, Math.max(...rows) + 1)] }
        : { rpmMin: 0, rpmMax: 0, roMin: 0, roMax: 0 };
    const follow: FollowSpec = { cam, named, roFactor: est.roFactor, grid: { rpm, ro }, offsets, box, cells };
    const step = (n: number, stage: number, label: string): CamStep => ({ n, intake: null, exhaust: null, moveMaxRo: 100, stage, label });
    const steps: CamStep[] = opts.referenceOnly
        ? [step(1, 0, `${JA[cam]}・走行中の動作テスト（カム角は変更しない）`)]
        : [
            step(1, 0, `${JA[cam]}・基準（車のマップのまま）`),
            ...Array.from({ length: stages }, (_, i) => step(i + 2, i + 1, `${JA[cam]}・変えた角度 ${i + 1}／${stages}`)),
            step(stages + 2, 0, `${JA[cam]}・基準に戻す`),
        ];
    return { kind: 'follow', steps, follow, ...(leftOut.length ? { leftOut } : {}) };
}

/** Whether a test cell of the file is offered as a plan today, and why not when it is not. */
export type TestCellToday =
    | { offered: true; form: 'pass' | 'pull'; gear: number | null }
    | { offered: false; why: 'noBaseline' | 'notInResults' | 'searched' | 'noChange' | NotPossibleReason; proposedGear: number | null };

export interface OrderedTestCell { index: number; cell: TestCell; today: TestCellToday }

/**
 * The file's test cells in the order they are driven, each with whether today's driving reaches it.
 *
 * A plan is made from step 0's list ("today's checks": the cells the simulation says the angle
 * matters in, crossed with where the car was driven — design §3.4, §3.5, the owner's correction of
 * 2026-12-18), not from a list of cells chosen at the desk. So a test cell is offered only when its
 * (rpm, RO) is in that list as possible. A full-load cell every pull crossed too fast carries the
 * gear the list proposes: driven that way on the usual road, it enters the list.
 * Part load first, full load last (§3.5); within each, the list's own order (the larger simulated
 * effect first, then the less driving).
 */
export function orderTestCells(est: VanosEstimateV2, today: TodaysChecks | null, fullLoadRo = TEST_MATCH.fullLoadRo): OrderedTestCell[] {
    const same = (c: TestCell, x: { rpm: number; ro: number }) => Math.abs(x.rpm - c.rpm) <= 1
        && (c.ro >= fullLoadRo ? x.ro >= fullLoadRo : Math.abs(x.ro - c.ro) <= 0.1);
    const rank = new Map<number, number>();
    const out = est.test.cells.map((cell, index): OrderedTestCell => {
        if (!today) return { index, cell, today: { offered: false, why: 'noBaseline', proposedGear: null } };
        const p = today.possible.findIndex(x => same(cell, x.cell));
        if (p >= 0) { rank.set(index, p); return { index, cell, today: { offered: true, form: today.possible[p].form, gear: today.possible[p].gear ?? null } }; }
        const np = today.notPossible.find(x => same(cell, x.cell));
        const pr = today.proposals.find(x => same(cell, x.cell));
        return { index, cell, today: { offered: false, why: np ? np.reason : 'notInResults', proposedGear: pr ? pr.gear : null } };
    });
    const key = (o: OrderedTestCell) => [o.today.offered ? 0 : 1, o.cell.ro >= fullLoadRo ? 1 : 0, rank.get(o.index) ?? 1e9, o.index];
    return out.sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; });
}

export type StepVerdict = 'inside' | 'above' | 'below' | 'reversed' | 'noExpectation' | 'noMeasurement';

export interface StepComparison {
    rpm: number;
    ro: number;
    cam: Cam;
    angle_display: number;
    expected: Expected | null;
    /** Held steps of the page's cam test at this cell and angle, as air changes in %. */
    runs: number[];
    meanPct: number | null;
    verdict: StepVerdict;
}

/**
 * How near a result has to be to a test cell to count for it.
 *
 * A part-load result is a cell's by identity: it was counted on the test's own grid for that cell
 * (passResult.ts) and says which. One held by hand at a point (a plan made in the editor) counts
 * within the window a held step is measured in, ±2 RO. Until 2026-12-22 the RO window was a fifth of
 * the cell's opening, so a result at RO 25 was shown for the cell at RO 30, which had not been
 * tested (screen check of 2026-12-21). Full load: a full-load cell takes a full-load result.
 */
export const TEST_MATCH = { rpm: 150, ro: 2, angleDeg: 0.75, fullLoadRo: 85 };
const matchesCell = (f: RoFactor, cell: TestCell, h: StepRatio) => {
    if (h.pass) return h.pass.cam === cell.cam && Math.abs(h.pass.cell.rpm - cell.rpm) <= 1 && Math.abs(h.pass.cell.ro - cell.ro) <= 0.1;
    if (h.rpm === null || h.ro === null || Math.abs(h.rpm - cell.rpm) > TEST_MATCH.rpm) return false;
    // A held or pulled step carries the opening as logged: the map's RO.
    return cell.ro >= TEST_MATCH.fullLoadRo ? h.ro >= TEST_MATCH.fullLoadRo : Math.abs(h.ro - openingsOf(f, cell).mapRo) <= TEST_MATCH.ro;
};

/**
 * The test steps against what the car measured: a result counts for a test step when it is the
 * cell's (`TEST_MATCH`), the cell's cam is at the step's angle and the other cam is on the map. The
 * reference steps get no verdict — they are what the others are measured against.
 */
export function compareTest(est: Pick<TestSource, 'test' | 'roFactor'>, held: readonly StepRatio[]): StepComparison[] {
    const out: StepComparison[] = [];
    for (const cell of est.test.cells) {
        const other: Cam = cell.cam === 'intake' ? 'exhaust' : 'intake';
        for (const st of [...cell.steps, ...(cell.tried ?? [])]) {
            if (st.role !== 'test') continue;
            const kw = displayToDegKw(cell.cam, st.angle_display);
            const runs = held
                // The cell's RO too: a part-load cell and a full-load cell at the same rpm, cam and
                // angle are two tests (verify:vanos-workflow 5.4).
                .filter(h => h.ratio !== null && h[other] === null && h[cell.cam] !== null
                    && matchesCell(est.roFactor, cell, h) && Math.abs(h[cell.cam]! - kw) <= TEST_MATCH.angleDeg)
                // A part-load result carries one value per visit; a held or pulled step is one run.
                .flatMap(h => (h.pass ? h.pass.visits.map(v => (v.ratio - 1) * 100) : [(h.ratio! - 1) * 100]));
            const meanPct = runs.length ? runs.reduce((a, b) => a + b, 0) / runs.length : null;
            let verdict: StepVerdict;
            if (!st.expected) verdict = 'noExpectation';
            else if (meanPct === null) verdict = 'noMeasurement';
            else {
                const mid = (st.expected.min_pct + st.expected.max_pct) / 2;
                if (Math.sign(meanPct) !== 0 && Math.sign(mid) !== 0 && Math.sign(meanPct) !== Math.sign(mid) && Math.abs(meanPct) > 2) verdict = 'reversed';
                else if (meanPct > st.expected.max_pct) verdict = 'above';
                else if (meanPct < st.expected.min_pct) verdict = 'below';
                else verdict = 'inside';
            }
            out.push({ rpm: cell.rpm, ro: cell.ro, cam: cell.cam, angle_display: st.angle_display, expected: st.expected, runs, meanPct, verdict });
        }
    }
    return out;
}

/**
 * Version 2 as the cells BASELINE's check list reads (`fill.cells`, the shape version 1 had): one
 * cell per computed (rpm, RO) of `results`, C2 and D2 at the valve's full reverse flow (factor 1, the
 * setting the tabs draw first), the proposal's angles, and the car's own angles read from its map the
 * DME's way: at the point's RO on the map (`f`, the car's kl_aq_rel_rf_fakt), not at the row's number. Without it the list said "read a simulation file" with one loaded (design-flow test,
 * 2026-12-19): version 1 was retired and BASELINE still asked for it.
 */
export function fillView(est: VanosEstimateV2, f: RoFactor): { fill: { cells: FillCell[] }; camAlone: CamAlonePoint[] } {
    const at = (m: Map16, rpm: number, ro: number) => {
        // Bilinear on the car's breakpoints, clamped at the edges, as lookup() in simLayers does.
        const seg = (axis: number[], v: number) => {
            if (v <= axis[0]) return [0, 0, 0] as const;
            for (let i = 0; i < axis.length - 1; i++) if (v <= axis[i + 1]) return [i, i + 1, (v - axis[i]) / (axis[i + 1] - axis[i])] as const;
            return [axis.length - 1, axis.length - 1, 0] as const;
        };
        const [x0, x1, fx] = seg(m.x_axis, rpm), [y0, y1, fy] = seg(m.y_axis, ro);
        const v = (r: number, c: number) => m.values[r][c];
        return (v(y0, x0) * (1 - fx) + v(y0, x1) * fx) * (1 - fy) + (v(y1, x0) * (1 - fx) + v(y1, x1) * fx) * fy;
    };
    const byCell = new Map<string, FillCell>();
    for (const row of est.results.rows) {
        if (row.reverse_flow !== 1 || (row.setting !== 'C2' && row.setting !== 'D2')) continue;
        est.results.rpm.forEach((rpm, k) => {
            const gain = row.proposal_gain_pct[k];
            if (gain === null || gain === undefined) return;
            const key = `${rpm}:${row.ro}`;
            let cell = byCell.get(key);
            if (!cell) {
                const [inP, exP] = row.proposal_angles[k];
                // The row is the table's RO; the DME reads the car's map with the map's (opening.ts).
                // Read at the row's own number, a point the file left at the car's angle looked
                // moved by up to 3 degrees below 2,400 rpm, and the map point under it was listed
                // neither as measured nor as not measured (first real drive with the 8th file).
                const mapRo = mapRoAt(f, rpm, row.ro);
                const stock = { intake: at(est.maps.intake.car, rpm, mapRo), exhaust: at(est.maps.exhaust.car, rpm, mapRo) };
                cell = {
                    rpm, ro: row.ro, mapRo, table_pct: row.base_pct[k] ?? 0,
                    angles: { stock, proposal: { intake: inP, exhaust: exP }, steps: [{ intake: inP, exhaust: exP }] },
                    estimate: { proposal: {}, steps: [] }, direction: 'up', write_candidate_pct: null,
                };
                byCell.set(key, cell);
            }
            cell.estimate.proposal[row.setting] = { inlet_gain_pct: gain, estimate_pct: gain, converged: true, run_folder: '' };
        });
    }
    const cells = [...byCell.values()];
    for (const c of cells) {
        const s = Object.values(c.estimate.proposal).map(m => Math.sign(m.inlet_gain_pct)).filter(x => x !== 0);
        c.direction = s.length && s.every(x => x > 0) ? 'up' : s.length && s.every(x => x < 0) ? 'down' : 'split';
    }
    return { fill: { cells }, camAlone: camAloneView(est, f) };
}

/**
 * What the file says a cam moved alone gains, per computed (rpm, RO): the largest value over every
 * row of that RO (each setting, each reverse-flow factor), and null as soon as one row has none —
 * a calculation that was not run under one setting is not "no change" under it. Empty for a file
 * made before the rows carried it.
 */
export function camAloneView(est: VanosEstimateV2, f: RoFactor): CamAlonePoint[] {
    if (!est.results.rows.some(r => r.cam_alone_gain_pct)) return [];
    const out: CamAlonePoint[] = [];
    for (const ro of [...new Set(est.results.rows.map(r => r.ro))]) {
        const rows = est.results.rows.filter(r => r.ro === ro);
        est.results.rpm.forEach((rpm, k) => {
            const most = (cam: Cam): number | null => {
                const v = rows.map(r => r.cam_alone_gain_pct?.[cam][k] ?? null);
                return v.some(x => x === null) ? null : Math.max(...(v as number[]));
            };
            out.push({ rpm, ro, mapRo: mapRoAt(f, rpm, ro), intake: most('intake'), exhaust: most('exhaust') });
        });
    }
    return out;
}

/**
 * Version 2's test steps as the cells RESULT grades against (`fill.cells`): one cell per test step,
 * at the cell's rpm and RO, the moved cam at the step's angle and the other at the car's, and one
 * model per calculation the file ran for it (setting × reverse-flow factor). Several steps share a
 * cell's rpm and RO, so scoreSteps picks the one whose angles the step was held at.
 */
export function testFillView(est: VanosEstimateV2, f: RoFactor): { fill: { cells: FillCell[] } } {
    const cells: FillCell[] = [];
    for (const c of est.test.cells) {
        for (const st of c.steps) {
            if (st.role !== 'test' || !st.expected) continue;
            const proposal = { ...c.car_angles, [c.cam]: st.angle_display };
            const proposalModels: FillCell['estimate']['proposal'] = {};
            for (const b of st.expected.by) proposalModels[`${b.setting}·${b.reverse_flow}`] = { inlet_gain_pct: b.pct, estimate_pct: b.pct, converged: true, run_folder: '' };
            const { min_pct: lo, max_pct: hi } = st.expected;
            cells.push({
                rpm: c.rpm, ro: c.ro, mapRo: mapRoAt(f, c.rpm, c.ro), table_pct: 0,
                angles: { stock: { ...c.car_angles }, proposal, steps: [proposal] },
                estimate: { proposal: proposalModels, steps: [] },
                direction: lo > 0 && hi > 0 ? 'up' : lo < 0 && hi < 0 ? 'down' : 'split',
                write_candidate_pct: null,
            });
        }
    }
    return { fill: { cells } };
}
