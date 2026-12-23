import type { Cam } from '@/lib/vanos/camCommand';
import { degKwToDisplay, displayToDegKw } from '@/lib/vanos/estimate';
import { TEST_MATCH, type TestCell, type VanosEstimateV2 } from '@/lib/vanos/estimateV2';
import type { StepRatio } from '@/lib/vanos/stepResult';
import { banksAgree, WRITE_GATE, type WriteGate } from '@/lib/vanos/writeGate';
import { isFullLoad, sameCell } from './fieldTestCells';

/**
 * Which measured cells can be written, and at which of the measured angles.
 *
 * TEMPORARY, like flowStandIn.ts: the assistant prepares the same write by voice, so the choice of
 * the angle belongs in one function that both call. That one is being written with the voice tools;
 * this file goes when it arrives. What may be written at all is `writeGate`'s here already.
 */

/** Why a measured cell is not written, as one word the screen has a sentence for. */
export type WhyNot = 'runs' | 'noGain' | 'simulation' | 'spread' | 'banks' | 'fullLoad' | 'oldTable';
export const WHY_NOT: readonly WhyNot[] = ['runs', 'noGain', 'simulation', 'spread', 'banks', 'fullLoad', 'oldTable'];

export interface WriteCell {
    cell: TestCell;
    cam: Cam;
    rpm: number;
    ro: number;
    /** The measured angle that is written, or with `why` the farthest one measured; as the screen shows it. */
    angle: number;
    carAngle: number;
    airPct: number | null;
    runs: number;
    why: WhyNot | null;
    step: StepRatio;
}

const pct = (ratio: number) => (ratio - 1) * 100;
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** A step's own runs, %: a visit each for part load, the step itself otherwise. */
export const runsOfStep = (s: StepRatio): number[] => (s.pass ? s.pass.visits.map(v => pct(v.ratio)) : s.ratio === null ? [] : [pct(s.ratio)]);

/** The steps of a test cell: only its cam commanded, counted for this cell or held nearest to it. */
export function stepsOf(est: VanosEstimateV2, steps: readonly StepRatio[], cell: TestCell): StepRatio[] {
    const other: Cam = cell.cam === 'intake' ? 'exhaust' : 'intake';
    const full = isFullLoad(cell.ro);
    const nearest = (rpm: number) => !est.test.cells.some(c => c.cam === cell.cam && isFullLoad(c.ro) === full
        && Math.abs(c.ro - cell.ro) <= 0.1 && Math.abs(c.rpm - rpm) < Math.abs(cell.rpm - rpm));
    return steps.filter(s => {
        if (s[cell.cam] === null || s[other] !== null) return false;
        if (s.pass) return s.pass.cam === cell.cam && sameCell(s.pass.cell, cell);
        if (s.rpm === null || s.ro === null || Math.abs(s.rpm - cell.rpm) > TEST_MATCH.rpm || !nearest(s.rpm)) return false;
        return full ? isFullLoad(s.ro) : Math.abs(s.ro - cell.ro) <= TEST_MATCH.ro;
    });
}

function whyNot(cell: TestCell, step: StepRatio, gate: WriteGate): WhyNot | null {
    // Less than the screen's own rounding is no gain: a cell offered as "0 %" would say nothing.
    if (gate.ok) return pct(gate.ratio ?? 1) >= 0.5 ? null : 'noGain';
    if (step.pull) return 'fullLoad';
    if (step.ratio === null) return 'runs';
    if (gate.runs === 0) return 'oldTable';
    if (gate.runs < WRITE_GATE.minRuns) return 'runs';
    const banks = step.pass ? step.pass.visits.map(v => banksAgree({ bankRatios: v.bankRatios })) : [banksAgree(step)];
    if (banks.some(b => b !== true)) return 'banks';
    const kw = step[cell.cam]!;
    const expected = cell.steps.some(s => s.expected && Math.abs(displayToDegKw(cell.cam, s.angle_display) - kw) <= TEST_MATCH.angleDeg);
    return expected ? 'simulation' : 'spread';
}

/**
 * Every test cell with something measured. Of the angles that may be written, the one that gave the
 * most air; where none may be, the farthest measured and why it is not.
 */
export function writeCells(est: VanosEstimateV2, steps: readonly StepRatio[], gateOf: (s: StepRatio) => WriteGate): WriteCell[] {
    return est.test.cells.flatMap(cell => {
        const carAngle = cell.car_angles[cell.cam];
        const all = stepsOf(est, steps, cell).map((step): WriteCell => {
            const gate = gateOf(step);
            const own = runsOfStep(step);
            return {
                cell, cam: cell.cam, rpm: cell.rpm, ro: cell.ro, carAngle, step,
                angle: degKwToDisplay(cell.cam, step[cell.cam]!),
                airPct: gate.ratio === null ? mean(own) : pct(gate.ratio),
                runs: Math.max(gate.runs, own.length),
                why: whyNot(cell, step, gate),
            };
        });
        if (!all.length) return [];
        const go = all.filter(c => c.why === null);
        if (go.length) return [go.reduce((a, b) => ((b.airPct ?? 0) > (a.airPct ?? 0) ? b : a))];
        return [all.reduce((a, b) => (Math.abs(b.angle - carAngle) > Math.abs(a.angle - carAngle) ? b : a))];
    });
}

/**
 * The cells in the order they go into the plan. Two test cells can stand nearest the same breakpoint
 * of the VANOS map, and the later one keeps the place: so the nearest to a breakpoint goes last.
 */
export function inPlanOrder(cells: readonly WriteCell[], axes: (cam: Cam) => { rpm: number[]; ro: number[] } | null): WriteCell[] {
    const off = (c: WriteCell) => {
        const a = axes(c.cam);
        if (!a) return 0;
        const near = (xs: number[], v: number) => Math.min(...xs.map(x => Math.abs(x - v)));
        return near(a.rpm, c.rpm) / 100 + near(a.ro, c.ro);
    };
    return [...cells].sort((a, b) => off(b) - off(a));
}
