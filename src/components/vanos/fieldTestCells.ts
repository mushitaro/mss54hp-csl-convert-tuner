import type { Cam } from '@/lib/vanos/camCommand';
import type { CamPlan } from '@/lib/vanos/camController';
import type { TodaysChecks } from '@/lib/vanos/checks';
import { degKwToDisplay, displayToDegKw } from '@/lib/vanos/estimate';
import { isDriven } from '@/lib/vanos/drivenCells';
import { TEST_MATCH, type OrderedTestCell, type StepComparison, type TestCell, type TestSource } from '@/lib/vanos/estimateV2';
import type { FollowSpec } from '@/lib/vanos/follow';

/** What FIELD TEST and DIFFERENCE count and place on the one map of rpm by RO. Pure. */

export type CamChoice = Cam | 'full';

export const isFullLoad = (ro: number) => ro >= TEST_MATCH.fullLoadRo;

/**
 * The map's lines: the simulation's own points at part load, and the points of `cam`'s own map
 * where the car was driven and the simulation has no cell (the driven cells, design D8). Full load
 * is one line of its own.
 */
export function gridAxes(est: TestSource, cam: Cam): { rpm: number[]; ro: number[] } {
    const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
    const driven = est.test.cells.filter(c => isDriven(c) && c.cam === cam);
    return {
        rpm: uniq([...est.results.rpm, ...driven.map(c => c.rpm)]),
        ro: uniq([...est.results.rows.map(r => r.ro).filter(ro => !isFullLoad(ro)), ...driven.map(c => c.ro)]),
    };
}

export const sameCell = (a: { rpm: number; ro: number }, b: { rpm: number; ro: number }) =>
    Math.abs(a.rpm - b.rpm) <= 1 && (isFullLoad(a.ro) ? isFullLoad(b.ro) : Math.abs(a.ro - b.ro) <= 0.1);

/** Whether a cell stands on a choice's map: full load is one map for both cams. */
export const onMapOf = (choice: CamChoice, c: { cam: Cam; ro: number }) => (choice === 'full' ? isFullLoad(c.ro) : c.cam === choice && !isFullLoad(c.ro));

export const cellsOf = (order: readonly OrderedTestCell[], choice: CamChoice) => order.filter(o => onMapOf(choice, o.cell));

/** The simulated air change of a cell's last test step, %: the middle and the two ends. */
export function expectedAt(cell: TestCell): { lo: number; hi: number; mid: number } | null {
    const last = cell.steps.filter(s => s.role === 'test' && s.expected).at(-1)?.expected;
    return last ? { lo: last.min_pct, hi: last.max_pct, mid: (last.min_pct + last.max_pct) / 2 } : null;
}

/** The measured air change of a cell at the largest angle that was measured, %. */
export function measuredAt(compared: readonly StepComparison[], cell: TestCell): StepComparison | null {
    const own = compared.filter(c => c.cam === cell.cam && sameCell(c, cell) && c.meanPct !== null);
    const car = cell.car_angles[cell.cam];
    return own.reduce<StepComparison | null>((far, c) => (!far || Math.abs(c.angle_display - car) > Math.abs(far.angle_display - car) ? c : far), null);
}

/** The nearest line of an axis, or -1 beyond half a spacing outside it. */
export function nearestLine(axis: readonly number[], v: number): number {
    if (axis.length < 2) return -1;
    const last = axis.length - 1;
    if (v < axis[0] - (axis[1] - axis[0]) / 2 || v > axis[last] + (axis[last] - axis[last - 1]) / 2) return -1;
    let best = 0;
    for (let i = 1; i <= last; i++) if (Math.abs(axis[i] - v) < Math.abs(axis[best] - v)) best = i;
    return best;
}

/** Steady passes the recorded driving made through a cell (a simulated one, or a driven one of
 *  `cam`'s map); 0 where it made none. */
export function passesAt(today: TodaysChecks | null, rpm: number, ro: number, cam: Cam): number {
    return today?.possible.find(p => p.form === 'pass' && sameCell(p.cell, { rpm, ro }))?.visitsSeen
        ?? today?.driven.find(d => d.cam === cam && sameCell(d, { rpm, ro }))?.visitsSeen ?? 0;
}

/** How many part-load cells of the map the driving gave a steady pass: the simulation's, and
 *  `cam`'s driven ones. A point that is both (the simulation moves the other cam there) is one cell
 *  of the map, counted once. */
export const drivenCells = (today: TodaysChecks | null, cam: Cam) => {
    const at = (c: { rpm: number; ro: number }) => `${c.rpm}:${Math.round(c.ro * 100) / 100}`;
    return new Set([...(today?.possible.filter(p => p.form === 'pass').map(p => at(p.cell)) ?? []), ...(today?.driven.filter(d => d.cam === cam).map(at) ?? [])]).size;
};

const change = (cam: Cam, fromKw: number, toKw: number) => degKwToDisplay(cam, toKw) - degKwToDisplay(cam, fromKw);

/** A stage's change of a follow plan, in the angles the screen shows. Both signs in one stage: ±. */
function stageChange(spec: FollowSpec, stage: number): string | null {
    if (stage === 0) return null;
    const all = spec.cells.map(c => change(spec.cam, c.car, c.angles[Math.min(stage, c.angles.length - 1)]));
    const far = Math.round(Math.max(...all.map(Math.abs)));
    const up = all.some(v => v > 0.5), down = all.some(v => v < -0.5);
    return `${up && down ? '±' : down ? '−' : '+'}${far}°`;
}

/** The change of each step of a plan ("+5°"), null for a step at the car's own angle. */
export function planChanges(plan: CamPlan): (string | null)[] {
    if (plan.kind === 'follow' && plan.follow) return plan.steps.map(s => stageChange(plan.follow!, s.stage ?? 0));
    const cam = camOfPlan(plan);
    const first = plan.steps[0]?.[cam];
    return plan.steps.map(s => {
        const kw = s[cam];
        if (kw === null || first === null || first === undefined) return null;
        const d = Math.round(change(cam, first, kw));
        return d === 0 ? null : `${d > 0 ? '+' : '−'}${Math.abs(d)}°`;
    });
}

export function camOfPlan(plan: CamPlan): Cam {
    if (plan.follow) return plan.follow.cam;
    return plan.steps.some(s => s.intake !== null) ? 'intake' : 'exhaust';
}

/** The angle a full-load step fixes the cam at, as shown. */
export function fixedAngle(plan: CamPlan, step: number): number | null {
    const cam = camOfPlan(plan);
    const kw = plan.steps[step - 1]?.[cam];
    return typeof kw === 'number' ? degKwToDisplay(cam, kw) : null;
}

/** The steps the file holds for a choice, as changes: 現在値 → +5° → … (the longest cell's). */
export function choiceChanges(cells: readonly TestCell[]): (string | null)[] {
    const longest = cells.reduce<TestCell | null>((a, c) => (!a || c.steps.length > a.steps.length ? c : a), null);
    if (!longest) return [];
    const signs = cells.map(c => {
        const last = c.steps.filter(s => s.role === 'test').at(-1);
        return last ? Math.sign(last.angle_display - c.car_angles[c.cam]) : 0;
    });
    const mixed = signs.some(s => s > 0) && signs.some(s => s < 0);
    return longest.steps.map(s => {
        if (s.role === 'reference') return null;
        const kw = displayToDegKw(longest.cam, s.angle_display), car = displayToDegKw(longest.cam, longest.car_angles[longest.cam]);
        const d = Math.round(change(longest.cam, car, kw));
        return `${mixed ? '±' : d < 0 ? '−' : '+'}${Math.abs(d)}°`;
    });
}

export const signed = (v: number, digits = 0) => {
    const r = Number(v.toFixed(digits));
    return r === 0 ? (0).toFixed(digits) : `${r > 0 ? '+' : '−'}${Math.abs(r).toFixed(digits)}`;
};
