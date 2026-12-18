/**
 * The VANOS estimate, version 2 and on — a calculated VANOS map proposal for this car, the step-1
 * test that checks it, and what the calculation says about both — read here.
 *
 * Version 1 (estimate.ts) carries the proposal CHANGE can write: angles on the car's own breakpoints
 * and an estimate for every fill cell they move. Version 2 is the shape every later calculation is
 * written in (OpenWAM `Source/LightVE/estimate/vanos_estimate.py`, one script for every LightVE
 * experiment): the proposal may sit on breakpoints the car does not have (the first one moves the
 * intake map's 7,000 rpm column to 3,500 rpm), so the tab shows it for LOOKING and offers its step-1
 * test, and nothing here reaches a write. `writable: false` comes with the reason, and no code path
 * takes the proposal's maps further than the screen (`estimateMayWrite`).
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
import { checkTable, displayToDegKw, type Cam, type TableBytes, type TableCheck } from './estimate';
import type { CamStep, CamPlan } from './camController';
import type { StepRatio } from './stepResult';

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
    ro: number;
    cam: Cam;
    hold_ro_min: number;
    hold: string;
    car_angles: { intake: number; exhaust: number };
    steps: TestStep[];
}

export interface ResultRow {
    setting: string;
    reverse_flow: number;
    ro: number;
    base_pct: (number | null)[];
    compare_gain_pct: (number | null)[] | null;
    proposal_gain_pct: (number | null)[];
    proposal_angles: [number, number][];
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

/** True when a proposal's rpm axis is not the car's: such a proposal is never written. */
export function axisChanges(est: VanosEstimateV2): boolean {
    return (['intake', 'exhaust'] as const).some(c => est.maps[c].axis_added.length > 0 || est.maps[c].axis_removed.length > 0);
}

/** Written only when it says so AND keeps the car's axes. Today nothing writes a version 2. */
export function estimateMayWrite(est: VanosEstimateV2): boolean {
    return est.writable && !axisChanges(est);
}

const JA: Record<Cam, string> = { intake: '吸気', exhaust: '排気' };

/**
 * One cell of the test as a step-1 plan (CAM TEST): the cell's cam only, in °KW, the other left on
 * the map for every step (a cam that never moves needs no hand-back).
 */
export function planFor(est: VanosEstimateV2, cell: TestCell): CamPlan {
    const steps: CamStep[] = cell.steps.map((st, i) => {
        const kw = displayToDegKw(cell.cam, st.angle_display);
        return {
            n: i + 1,
            intake: cell.cam === 'intake' ? kw : null,
            exhaust: cell.cam === 'exhaust' ? kw : null,
            moveMaxRo: est.test.move_max_ro,
            label: `${cell.rpm.toLocaleString('en-US')} rpm · ${JA[cell.cam]} ${st.angle_display}${st.role === 'reference' ? '（基準）' : ''}`,
        };
    });
    return { kind: 'drive', steps };
}

export type StepVerdict = 'inside' | 'above' | 'below' | 'reversed' | 'noExpectation' | 'noMeasurement';

export interface StepComparison {
    rpm: number;
    cam: Cam;
    angle_display: number;
    expected: Expected | null;
    /** Held steps of the page's cam test at this cell and angle, as air changes in %. */
    runs: number[];
    meanPct: number | null;
    verdict: StepVerdict;
}

/** How near a held step has to be to a test cell to count for it. */
export const TEST_MATCH = { rpm: 150, angleDeg: 0.75 };

/**
 * The test steps against what step 1 held: a held step counts for a test step when its rpm is within
 * ±150 of the cell, the cell's cam is at the step's angle and the other cam is on the map. The
 * reference steps get no verdict — they are what the others are measured against.
 */
export function compareTest(est: VanosEstimateV2, held: readonly StepRatio[]): StepComparison[] {
    const out: StepComparison[] = [];
    for (const cell of est.test.cells) {
        const other: Cam = cell.cam === 'intake' ? 'exhaust' : 'intake';
        for (const st of cell.steps) {
            if (st.role !== 'test') continue;
            const kw = displayToDegKw(cell.cam, st.angle_display);
            const runs = held
                .filter(h => h.ratio !== null && h.rpm !== null && h[other] === null && h[cell.cam] !== null
                    && Math.abs(h.rpm - cell.rpm) <= TEST_MATCH.rpm && Math.abs(h[cell.cam]! - kw) <= TEST_MATCH.angleDeg)
                .map(h => (h.ratio! - 1) * 100);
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
            out.push({ rpm: cell.rpm, cam: cell.cam, angle_display: st.angle_display, expected: st.expected, runs, meanPct, verdict });
        }
    }
    return out;
}
