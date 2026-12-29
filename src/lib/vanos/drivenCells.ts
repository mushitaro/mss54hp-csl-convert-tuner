/**
 * The cells the car's own driving gives the VANOS test, where the simulation has none (design D8,
 * the owner, 2026-12-18: 「シミュレーションのファイルが無い車でも回る形にする。走行データの範囲の中を
 * 小さい角度の刻みで動かして探す。シミュレーションは、あれば順番と刻みを決める」; built 2026-12-26,
 * after the first car's daily drive lay wholly outside its simulation and nothing was offered).
 *
 * A driven cell is a breakpoint of the cam's own map (checks.ts `DrivenCell`). It is measured in the
 * same form as a simulated one: the app follows a copy of the map while the driver passes through
 * with a steady pedal, three visits a stage (follow.ts, passResult.ts). What differs is where the
 * angles come from. A simulated cell's steps are the file's. A driven cell has no number to go by,
 * so its steps are searched, one `stepDeg` at a time, by what the car measured (design §3.5, the
 * safety table: "± 5° ずつ、λ 積分器の動きをシミュレーションの代わりにし、5 % を超えたらその向きに進めない"):
 *
 *     first     one step towards the larger display angle (the other way where the map cannot store it)
 *     more air  (by `minGainPct` over the step before): one step further the same way, next time
 *     no gain   the first step only: the other direction, next time
 *     over `maxChangePct` either way, the window's edge, or the map's limit: that direction ends
 *
 * A plan never jumps: its stages go car → 1 step → 2 steps …, each `stepDeg` from the one before
 * (the controller refuses more for a stage with no simulation), so a cell that goes on to the second
 * step is measured at the first again on the way. When both directions have ended the cell is
 * `searched`: what it gave is in the results and the write list, and no plan takes it again.
 *
 * Nothing here is a threshold of its own: the step is the controller's `maxStepDegNoSim`, the window
 * its `windowDeg`, the gain the write list's `minAirPct`, and 5 % is the design's rule above.
 */

import { VANOS_STORABLE } from '@/ported/ds2-tool/ds2';
import type { Cam } from './camCommand';
import { CAM_CONTROLLER_DEFAULTS } from './camController';
import type { DrivenCell } from './checks';
import { degKwToDisplay } from './estimate';
import { TEST_MATCH, type OrderedTestCell, type TestCell, type TestSource, type TestStep } from './estimateV2';
import type { StepRatio } from './stepResult';
import type { VanosMap } from './vanosMaps';
import type { RoFactor } from './opening';
import { WRITE_PICK } from './writePick';

export const DRIVEN_SEARCH = {
    stepDeg: CAM_CONTROLLER_DEFAULTS.maxStepDegNoSim,
    windowDeg: CAM_CONTROLLER_DEFAULTS.windowDeg,
    /** More air than the step before by this much: worth one more step (the write list's own bar). */
    minGainPct: WRITE_PICK.minAirPct,
    /** The measured air moved by more than this at a step: no further that way (design §3.5). */
    maxChangePct: 5,
};

/** The measured air change of a cell at an angle (°KW), %: null until three visits each side. */
function measuredPct(held: readonly StepRatio[], c: DrivenCell, kw: number): number | null {
    const other: Cam = c.cam === 'intake' ? 'exhaust' : 'intake';
    const own = held.filter(h => h.pass && h.ratio !== null && h.pass.cam === c.cam && h[other] === null
        && Math.abs(h.pass.cell.rpm - c.rpm) <= 1 && Math.abs(h.pass.cell.ro - c.ro) <= 0.1
        && h[c.cam] !== null && Math.abs(h[c.cam]! - kw) <= TEST_MATCH.angleDeg
        // Measured against the angle the car has there now (a result kept from before a write that
        // moved this cell was measured against another).
        && (h.pass.car === undefined || Math.abs(h.pass.car - c.car) <= TEST_MATCH.angleDeg));
    // The newest result at the angle: a later drive holds every visit of the earlier ones.
    const last = own.at(-1);
    return last ? (last.ratio! - 1) * 100 : null;
}

interface Direction { /** The angles to plan, °KW, nearest first; empty when the direction has ended. */ steps: number[]; gained: boolean }

function direction(held: readonly StepRatio[], c: DrivenCell, sign: 1 | -1, o = DRIVEN_SEARCH): Direction {
    const w = VANOS_STORABLE[c.cam];
    const steps: number[] = [];
    let before = 0, gained = false;
    for (let k = 1; k * o.stepDeg <= o.windowDeg + 1e-6; k++) {
        const a = c.car + sign * k * o.stepDeg;
        if (a < w.min || a > w.max) break;
        steps.push(a);
        const pct = measuredPct(held, c, a);
        if (pct === null) return { steps, gained };
        if (Math.abs(pct) > o.maxChangePct || pct - before < o.minGainPct) break;
        gained = true;
        before = pct;
    }
    return { steps: [], gained };
}

/**
 * The angles a driven cell is planned at next, °KW (the stages after the car's own), and whether its
 * search is over. The first direction is the one `firstDrivenStep` gives (the count of today's
 * checks replayed the drive against that one).
 */
export function drivenSteps(c: DrivenCell, held: readonly StepRatio[], o = DRIVEN_SEARCH): { steps: number[]; searched: boolean; tried: number[] } {
    const w = VANOS_STORABLE[c.cam];
    const up: 1 | -1 = c.cam === 'intake' ? 1 : -1;          // towards the larger display angle, in °KW
    const upOk = c.car + up * o.stepDeg >= w.min && c.car + up * o.stepDeg <= w.max;
    const first: 1 | -1 = upOk ? up : (-up as 1 | -1);
    const next = ((): { steps: number[]; searched: boolean } => {
        const a = direction(held, c, first, o);
        if (a.steps.length) return { steps: a.steps, searched: false };
        // More air the first way: the other way is not tried (the best angle lies on this side).
        if (a.gained) return { steps: [], searched: true };
        const b = direction(held, c, -first as 1 | -1, o);
        return { steps: b.steps, searched: !b.steps.length };
    })();
    // What was measured and the next plan does not pass through (the other direction, or all of it
    // once the search is over): kept for the results.
    const tried: number[] = [];
    for (const sign of [1, -1]) for (let k = 1; k * o.stepDeg <= o.windowDeg + 1e-6; k++) {
        const a = c.car + sign * k * o.stepDeg;
        if (!next.steps.includes(a) && measuredPct(held, c, a) !== null) tried.push(a);
    }
    return { ...next, tried };
}

/** A test cell made from the driving, not read from a simulation file. */
export const isDriven = (c: TestCell) => c.source === 'driving';

/** Today's driven cells as test cells: the car's angle, then the steps the search asks for next. */
export function drivenTestCells(driven: readonly DrivenCell[], held: readonly StepRatio[], o = DRIVEN_SEARCH): TestCell[] {
    return driven.map((c): TestCell => {
        const { steps, searched, tried } = drivenSteps(c, held, o);
        const car = degKwToDisplay(c.cam, c.car);
        const ref: TestStep = { angle_display: car, role: 'reference', expected: null };
        const other: Cam = c.cam === 'intake' ? 'exhaust' : 'intake';
        return {
            rpm: c.rpm, ro: c.ro, cam: c.cam, hold_ro_min: 0, hold: '',
            car_angles: { [c.cam]: car, [other]: degKwToDisplay(other, c.otherCar) } as TestCell['car_angles'],
            steps: [ref, ...steps.map((kw): TestStep => ({ angle_display: degKwToDisplay(c.cam, kw), role: 'test', expected: null })), ref],
            source: 'driving', ...(searched ? { searched: true } : {}), ...(c.notSteady ? { notSteady: true } : {}), ...(c.noChange ? { noChange: true } : {}),
            ...(tried.length ? { tried: tried.map((kw): TestStep => ({ angle_display: degKwToDisplay(c.cam, kw), role: 'test', expected: null })) } : {}),
        };
    });
}

/** Driven cells in the order they are offered, after the file's own (`index` counts on from them). */
export function orderDriven(cells: readonly TestCell[], from: number): OrderedTestCell[] {
    return cells.map((cell, k): OrderedTestCell => ({
        index: from + k, cell,
        today: cell.searched ? { offered: false, why: 'searched', proposedGear: null }
            : cell.noChange ? { offered: false, why: 'noChange', proposedGear: null }
            : cell.notSteady ? { offered: false, why: 'notSteady', proposedGear: null }
                : { offered: true, form: 'pass', gear: null },
    }));
}

/** What a plan over driven cells stands on: no results grid, the car's own breakpoints around. */
export function drivenSource(maps: { intake: VanosMap; exhaust: VanosMap }, roFactor: RoFactor, cells: TestCell[]): TestSource {
    const car = (m: VanosMap) => ({ car: { x_axis: m.rpm, y_axis: m.load } });
    // No full-load cell comes from driving, so nothing reads `move_max_ro`.
    return { roFactor, test: { move_max_ro: 0, cells }, results: { rpm: [], rows: [] }, maps: { intake: car(maps.intake), exhaust: car(maps.exhaust) } };
}

/**
 * The part-load cells one plan of a cam takes (design D8: the simulation, where there is one, gives
 * the order):
 *
 *   1  the simulation's cells that have no value, while one of them has never been followed at its
 *      angles (no row at all: the test of it has not been run);
 *   2  then the driven cells whose search is not over;
 *   3  then the simulation's cells that still have no value.
 *
 * Until 2026-12-26 the simulation's cells came first for as long as one had no value: a cell the
 * ordinary drive passes through once in a while never gets its three visits, and the driven cells
 * behind it were never measured. The two groups are never put in one plan: a plan's copy of the map
 * is drawn between its cells' own points, and a simulated point 0.2 RO from a map breakpoint would
 * leave that cell no place at all.
 */
export function planGroup(order: readonly OrderedTestCell[], cam: Cam, held: readonly StepRatio[]): { from: 'simulation' | 'driving'; cells: TestCell[] } | null {
    const mine = order.filter(o => o.today.offered && o.cell.cam === cam && o.cell.ro < TEST_MATCH.fullLoadRo).map(o => o.cell);
    const sim = mine.filter(c => !isDriven(c)), driven = mine.filter(isDriven);
    const rows = (c: TestCell) => held.filter(h => h.pass && h.pass.cam === cam && Math.abs(h.pass.cell.rpm - c.rpm) <= 1 && Math.abs(h.pass.cell.ro - c.ro) <= 0.1);
    const short = sim.filter(c => !rows(c).some(h => h.ratio !== null));
    if (short.some(c => !rows(c).length) || (sim.length && !driven.length)) return { from: 'simulation', cells: sim };
    if (driven.length) return { from: 'driving', cells: driven };
    return null;
}
