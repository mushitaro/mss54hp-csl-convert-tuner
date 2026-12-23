/**
 * Whether a step's result may go into a write (Motion design §9, "次へ進む条件"; D8, D10).
 *
 * Until 2026-12-21 the design stated the rule and CHANGE did not ask it: any single held step could
 * be added, a typed angle and ratio too, and the two banks were never compared (independent
 * review). The rule, asked here before a row is made:
 *
 *   - the step was measured on the three tables the car holds now, and has a ratio;
 *   - it was not read from a full-load acceleration (pullRange.ts): that reading is compared with
 *     the simulation only, until it has been confirmed on the car;
 *   - the same angles were compared at the same point in two runs or more, and the runs agree. A
 *     part-load result of the follow form (passResult.ts) is its own group: one run per separate
 *     visit to its cell, three or more;
 *   - both banks moved the same way in every run;
 *   - with a simulation for these angles: the car matched it, or was larger in the same direction,
 *     or lies between the two models (D10). The two models pointing opposite ways: never written;
 *   - without one (another angle than the proposal's, or a car with no simulation, D8): the car's
 *     own ratio, on the conditions above.
 *
 * The ratio a row takes is the mean of the runs, not the one step that was pressed.
 */
import { grade, mayWrite, REFERENCE_STEP_WORDS, scoreSteps, SCORE_DEFAULTS, VERDICT_WORDS } from './score';
import type { VanosEstimate } from './estimate';
import type { StepRatio } from './stepResult';

export interface WriteGate {
    ok: boolean;
    /** Why not, in the screen's words; null when it may. */
    why: string | null;
    /** The ratio the row takes: the mean of the runs. Null when it may not be written. */
    ratio: number | null;
    runs: number;
}

/** What the simulation side needs: the cells RESULT grades against, and the steps as the simulation
 *  is compared with them (against an earlier table after a write, lib/vanos/earlier.ts). */
export interface GateSim { fill: Pick<VanosEstimate, 'fill'> | null; steps: StepRatio[] }

export const WRITE_GATE = {
    angleDeg: 0.75,
    rpm: 150,
    /** Two held steps are the same comparison within this many points of RO: the window a held step
     *  is measured in (stepResult.ts roBand). It was a fifth of the opening until 2026-12-22, which
     *  let a step at RO 25 count for RO 30. */
    ro: 2,
    /** A bank whose change is under this (points) has no direction to disagree with. */
    bankFloorPct: 1,
    minRuns: SCORE_DEFAULTS.minRuns,
};

const sameAngle = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= WRITE_GATE.angleDeg);
const pct = (ratio: number) => (ratio - 1) * 100;
const no = (why: string, runs = 0): WriteGate => ({ ok: false, why, ratio: null, runs });

/** The runs of the same comparison as `step`: same table, same angles, same point. */
export function sameComparison(step: StepRatio, all: readonly StepRatio[]): StepRatio[] {
    if (step.rpm === null || step.ro === null) return [];
    return all.filter(s => s.ratio !== null && !s.pull && !s.pass && s.rpm !== null && s.ro !== null
        && s.table === step.table && sameAngle(s.intake, step.intake) && sameAngle(s.exhaust, step.exhaust)
        && Math.abs(s.rpm - step.rpm!) <= WRITE_GATE.rpm && Math.abs(s.ro - step.ro!) <= WRITE_GATE.ro);
}

/** The runs a result stands on, each with its banks: a part-load result's visits, or the held
 *  steps of the same comparison. */
function runsOf(step: StepRatio, all: readonly StepRatio[]): { pct: number; banks: boolean | null }[] {
    if (step.pass) return step.pass.visits.map(v => ({ pct: pct(v.ratio), banks: banksAgree({ bankRatios: v.bankRatios }) }));
    return sameComparison(step, all).map(s => ({ pct: pct(s.ratio!), banks: banksAgree(s) }));
}

/** Both banks moved the same way in a run (a change under the floor has no direction). */
export function banksAgree(s: Pick<StepRatio, 'bankRatios'>): boolean | null {
    const b = s.bankRatios;
    if (!b || b.length < 2) return null;
    const dirs = b.map(r => (Math.abs(pct(r)) < WRITE_GATE.bankFloorPct ? 0 : Math.sign(pct(r))));
    return !(dirs.includes(1) && dirs.includes(-1));
}

export function writeGate(step: StepRatio, all: readonly StepRatio[], tableNow: string, sim: GateSim | null): WriteGate {
    if (step.pull) return no('全開の加速から読んだ値は、シミュレーションと比べるだけで、書き込みには使いません（この読み方を実車で確かめるまで）');
    if (!step.table) return no('どの表で測ったステップかの記録が無いので、書き込みには使いません');
    if (step.table !== tableNow) return no('このステップは、車にいま入っている表とは別の表で測ったものです');
    if (step.ratio === null || step.rpm === null || step.ro === null) return no(step.missing ?? '空気量の比がまだ出ていません');
    if (step.intake === null && step.exhaust === null) return no('マップと同じ角度のステップなので、書くものがありません');

    const group = runsOf(step, all);
    const runs = group.map(r => r.pct);
    if (runs.length < WRITE_GATE.minRuns) {
        return no(`同じ所を同じ角度で比べたのが ${runs.length} 回です。${WRITE_GATE.minRuns} 回そろってから書けます`, runs.length);
    }
    const agree = group.map(r => r.banks);
    if (agree.some(a => a === null)) return no('左右のバンクの λ 積分器が両方そろっていない回があります。両方そろった記録で比べてから書けます', runs.length);
    if (agree.some(a => a === false)) return no('左右のバンクで、空気量の増減の向きが逆になった回があります。書かずに、もう一度比べてください', runs.length);

    const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
    const ratio = 1 + mean / 100;
    const ok: WriteGate = { ok: true, why: null, ratio, runs: runs.length };

    // The simulation's row for these angles at this point, when it has one.
    const row = sim?.fill ? scoreSteps(sim.fill, sim.steps).find(r => sameAngle(r.intake, step.intake) && sameAngle(r.exhaust, step.exhaust)
        && (step.pass ? Math.abs(r.rpm - step.rpm!) <= 1 && Math.abs(r.ro - step.ro!) <= 0.1
            : Math.abs(r.rpm - step.rpm!) <= 2 * WRITE_GATE.rpm && Math.abs(r.ro - step.ro!) <= Math.max(WRITE_GATE.ro, r.ro >= 85 ? 100 : 0))) : undefined;
    if (row && row.models.length) {
        if (row.split) return no('二つのモデルで、空気量が増えるか減るかが食い違う所です。書かずに、測る点として残します', runs.length);
        if (row.between || row.models.some(m => mayWrite(m.grade, m.estimatePct, true))) return ok;
        const words = [...new Set(row.models.map(m => VERDICT_WORDS[m.grade.verdict].ja))].join('・');
        return no(`シミュレーションと比べた結果が「${words}」です。書けるのは、合ったとき、実車の方が同じ向きに大きかったとき、二つのモデルの間に入ったときです`, runs.length);
    }
    if (row && row.missing === REFERENCE_STEP_WORDS) return no('マップと同じ角度のステップなので、書くものがありません', runs.length);

    // No simulation for these angles: the car's own ratio, when the runs agree with each other.
    const g = grade(mean, runs);
    const spread = SCORE_DEFAULTS.tFactor * (g.u ?? 0);
    if (spread > Math.max(SCORE_DEFAULTS.tFloor, SCORE_DEFAULTS.halfOfEstimate * Math.abs(mean))) {
        return no(`${runs.length} 回の結果がそろっていません（${runs.map(v => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`).join('、')} %）。もう一度比べてください`, runs.length);
    }
    return ok;
}
