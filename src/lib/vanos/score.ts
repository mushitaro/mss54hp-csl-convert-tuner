/**
 * The model's grade — the RESULT step's table and verdict (Motion design §9; review answer 05).
 *
 * Compared quantity: the IMPROVEMENT in air, in per cent — the car's (from the air ratio it
 * measured, (ratio − 1) × 100) against the estimate's (`inlet_gain_pct` of the setting, C2 or D2).
 * Not their quotient: a quotient near 1 passes a small estimate even when the car went the other
 * way, which is why 0.6's "car ÷ estimate within 0.9–1.1" was dropped.
 *
 *     e = car − simulation (points)      T = 2u, u = sd of the car's independent runs (points)
 *
 * Applied top to bottom, the first that holds:
 *
 *     insufficient     fewer than 2 runs, so u cannot be measured
 *     undeterminable   T > half the estimate's improvement (the spread is large against the effect)
 *     reversed         the car went the other way, by more than T
 *     magnitude        |e| > T
 *     matched          |e| ≤ T
 *
 * "2u" and "half" are the design's first values, to be set again once the spread of repeated
 * stock-angle runs is measured (§9). They are options here so that moving them is one argument.
 *
 * T is never under 1 point (`tFloor`, the owner's decision D10, 2026-12-21): two runs that came out
 * nearly equal gave T ≈ 0 and "size differs" for a car 0.1 point off. And a car between C2 and D2 is
 * what FIELD TEST calls "inside": the row says so (`between`) instead of "size differs" twice
 * (verify:vanos-workflow 5.5).
 */
import { displayToDegKw, type VanosEstimate } from './estimate';
import type { StepRatio } from './stepResult';

export type Verdict = 'insufficient' | 'undeterminable' | 'reversed' | 'magnitude' | 'matched';

export const SCORE_DEFAULTS = { tFactor: 2, tFloor: 1, halfOfEstimate: 0.5, minRuns: 2 };

export interface Grade {
    verdict: Verdict;
    /** Mean of the runs, per cent; null with no run. */
    carPct: number | null;
    /** sd of the runs, points; null below two runs. */
    u: number | null;
    /** 2u; null below two runs. */
    t: number | null;
    /** car − estimate, points; null with no run. */
    e: number | null;
}

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

export function grade(estimatePct: number, runsPct: number[], opts = SCORE_DEFAULTS): Grade {
    const carPct = runsPct.length ? mean(runsPct) : null;
    const e = carPct === null ? null : carPct - estimatePct;
    if (runsPct.length < opts.minRuns) return { verdict: 'insufficient', carPct, u: null, t: null, e };
    const m = carPct!;
    const u = Math.sqrt(runsPct.reduce((s, v) => s + (v - m) ** 2, 0) / (runsPct.length - 1));
    // "Cannot tell" asks whether the runs' own spread swamps the effect, so it uses 2u as measured;
    // the floor is the least margin a difference is judged with.
    const spread = opts.tFactor * u;
    const t = Math.max(spread, opts.tFloor ?? 0);
    const base = { carPct, u, t, e };
    if (spread > opts.halfOfEstimate * Math.abs(estimatePct)) return { verdict: 'undeterminable', ...base };
    if (Math.sign(m) !== 0 && Math.sign(m) === -Math.sign(estimatePct) && Math.abs(m) > t) return { verdict: 'reversed', ...base };
    if (Math.abs(e!) > t) return { verdict: 'magnitude', ...base };
    return { verdict: 'matched', ...base };
}

/**
 * The change may go into the maps: matched, or "magnitude" with the car larger in the same
 * direction — and two runs or more, which `grade` already required. Both banks agreeing is the
 * design's further condition; the record has one integrator mean per sample, so the caller passes it.
 */
export function mayWrite(g: Grade, estimatePct: number, banksAgree: boolean): boolean {
    if (!banksAgree || g.carPct === null) return false;
    if (g.verdict === 'matched') return true;
    return g.verdict === 'magnitude' && Math.sign(g.carPct) === Math.sign(estimatePct) && Math.abs(g.carPct) > Math.abs(estimatePct);
}

export interface ScoreRow {
    /** The estimate's fill cell this step was held nearest to. */
    rpm: number;
    ro: number;
    intake: number | null;
    exhaust: number | null;
    /** Held steps at these angles near this cell, each one run. */
    runs: number[];
    samples: number;
    /** Per setting (C2, D2): its improvement and the grade against it. Empty when the estimate has
     *  none for these angles (`missing` says why). */
    models: { name: string; estimatePct: number; grade: Grade }[];
    /** The two settings disagree on the direction: measure it, never write from either. */
    split: boolean;
    /** The car lies between the two settings (each says "size differs" by itself): the range FIELD
     *  TEST calls "inside". */
    between: boolean;
    missing: string | null;
}

/** How far a held step may be from an estimate cell and still be graded against it: the band a
 *  step is held in (± 150 rpm, stepResult) with room, and a fifth of the opening (at least 2 points).
 *  A part-load result of the follow form is not "near" a cell: it says which cell it is (`exactFill`). */
const NEAR_RPM = 300;
const nearRo = (ro: number) => Math.max(2, ro * 0.2);

function exactFill(est: Pick<VanosEstimate, 'fill'>, rpm: number, ro: number) {
    return est.fill.cells.find(c => Math.abs(c.rpm - rpm) <= 1 && Math.abs(c.ro - ro) <= 0.1) ?? null;
}

/** The fill cell nearest (rpm, RO), in the estimate's own breakpoints; null when none is near —
 *  a step held at idle is not a 1,400 rpm cell however the nearest one is chosen. */
function nearestFill(est: Pick<VanosEstimate, 'fill'>, rpm: number, ro: number) {
    let best: VanosEstimate['fill']['cells'][number] | null = null;
    let d = Infinity;
    for (const c of est.fill.cells) {
        // A held or pulled step carries the opening as logged, the map's RO: the cell's is compared
        // in the same one (opening.ts).
        const at = c.mapRo ?? c.ro;
        if (Math.abs(c.rpm - rpm) > NEAR_RPM || Math.abs(at - ro) > nearRo(at)) continue;
        const dd = Math.abs(c.rpm - rpm) / 100 + Math.abs(at - ro);
        if (dd < d) { d = dd; best = c; }
    }
    return best;
}

const ANGLE_TOL = 0.75;

/** A step that commanded the map's own angles: what the other steps are measured against. */
export const REFERENCE_STEP_WORDS = 'マップと同じ角度を指令したステップ（比べる基準。比は 1 に近いはず）';

/** Group step 1's held steps by cell and angles and grade each group against the estimate. */
export function scoreSteps(est: Pick<VanosEstimate, 'fill'> | null, steps: StepRatio[], opts = SCORE_DEFAULTS): ScoreRow[] {
    const rows = new Map<string, ScoreRow>();
    for (const s of steps) {
        if (s.ratio === null || s.rpm === null || s.ro === null) continue;
        const cell = est ? (s.pass ? exactFill(est, s.rpm, s.ro) : nearestFill(est, s.rpm, s.ro)) : null;
        const rpm = cell?.rpm ?? Math.round(s.rpm / 100) * 100;
        const ro = cell?.ro ?? Math.round(s.ro * 10) / 10;
        const key = `${rpm}:${ro}:${s.intake}:${s.exhaust}`;
        let row = rows.get(key);
        if (!row) {
            row = { rpm, ro, intake: s.intake, exhaust: s.exhaust, runs: [], samples: 0, models: [], split: false, between: false, missing: null };
            rows.set(key, row);
        }
        // One run per separate visit for a part-load result; a held or pulled step is one run.
        if (s.pass) row.runs.push(...s.pass.visits.map(v => (v.ratio - 1) * 100));
        else row.runs.push((s.ratio - 1) * 100);
        row.samples += s.heldN;
    }
    for (const row of rows.values()) {
        if (!est) { row.missing = 'シミュレーションのファイルが読まれていない'; continue; }
        // Version 2 has one cell per test step at the same rpm and RO: the one at the held angles.
        const here = est.fill.cells.filter(c => c.rpm === row.rpm && c.ro === row.ro);
        const heldAt = (c: (typeof here)[number]) => (['intake', 'exhaust'] as const).every(cam =>
            Math.abs((row[cam] ?? displayToDegKw(cam, c.angles.stock[cam])) - displayToDegKw(cam, c.angles.proposal[cam])) <= ANGLE_TOL);
        const cell = here.find(heldAt) ?? here[0];
        if (!cell) { row.missing = 'このセルのシミュレーションが無い'; continue; }
        // The plan's reference step: the map's own angles, commanded. Its ratio says only that
        // commanding them changed nothing; there is no simulation of it to grade against, and
        // "the simulation exists only at the proposal's angles" read as a fault (verify:vanos-workflow 5.5).
        const onStock = (['intake', 'exhaust'] as const).every(cam =>
            row[cam] === null || Math.abs(row[cam]! - displayToDegKw(cam, cell.angles.stock[cam])) <= ANGLE_TOL);
        if (onStock) { row.missing = REFERENCE_STEP_WORDS; continue; }
        // The estimate exists for the PROPOSAL's angles (the steps between are not computed yet).
        // The angles a step was held at, in °KW, must be the proposal's for its numbers to apply.
        const want = { intake: displayToDegKw('intake', cell.angles.proposal.intake), exhaust: displayToDegKw('exhaust', cell.angles.proposal.exhaust) };
        const stock = { intake: displayToDegKw('intake', cell.angles.stock.intake), exhaust: displayToDegKw('exhaust', cell.angles.stock.exhaust) };
        const at = (cam: 'intake' | 'exhaust') => row[cam] ?? stock[cam];
        if (Math.abs(at('intake') - want.intake) > ANGLE_TOL || Math.abs(at('exhaust') - want.exhaust) > ANGLE_TOL) {
            row.missing = `シミュレーションは確定案の角度（吸気 ${want.intake.toFixed(1)}、排気 ${want.exhaust.toFixed(1)} °KW）にしかない`;
            continue;
        }
        for (const [name, m] of Object.entries(cell.estimate.proposal)) {
            const pct = m.inlet_gain_pct;
            if (typeof pct === 'number' && m.converged) row.models.push({ name, estimatePct: pct, grade: grade(pct, row.runs, opts) });
        }
        const signs = new Set(row.models.map(m => Math.sign(m.estimatePct)).filter(x => x !== 0));
        row.split = signs.size > 1;
        const ests = row.models.map(m => m.estimatePct);
        const car = row.models[0]?.grade.carPct ?? null;
        row.between = !row.split && row.models.length >= 2 && car !== null
            && row.models.every(m => m.grade.verdict === 'magnitude')
            && car >= Math.min(...ests) && car <= Math.max(...ests);
    }
    return [...rows.values()].sort((a, b) => a.rpm - b.rpm || a.ro - b.ro);
}

/** The one-line summary (§9): what moved, where, by how much against the estimate. Japanese, in
 *  the screen's words (the design's step numbers are not the owner's). */
export function summaryLine(rows: ScoreRow[]): string {
    const done = rows.filter(r => r.runs.length > 0);
    if (!done.length) return 'カム角の試験の結果はまだありません。';
    const rpms = done.map(r => r.rpm);
    const car = done.map(r => mean(r.runs));
    const est = done.flatMap(r => r.models.map(m => m.estimatePct));
    const range = (a: number[]) => {
        const lo = Math.min(...a), hi = Math.max(...a);
        const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
        return Math.abs(hi - lo) < 0.05 ? `${f(lo)} %` : `${f(lo)}〜${f(hi)} %`;
    };
    const span = Math.min(...rpms) === Math.max(...rpms) ? `${rpms[0]} 回転` : `${Math.min(...rpms)}〜${Math.max(...rpms)} 回転`;
    return `カム角の試験：${span}で、空気量は ${range(car)} 変わりました。` + (est.length ? `シミュレーションは ${range(est)} でした。` : '比べられるシミュレーションはありません。');
}

export const VERDICT_WORDS: Record<Verdict, { ja: string; en: string }> = {
    insufficient: { ja: '走行が足りない（2 回要る）', en: 'Too few runs (2 needed)' },
    undeterminable: { ja: '判定できない', en: 'Cannot tell' },
    reversed: { ja: '向きが逆', en: 'Reversed' },
    magnitude: { ja: '大きさが違う', en: 'Size differs' },
    matched: { ja: '合った', en: 'Matched' },
};

/** A row whose car lies between C2 and D2 (`ScoreRow.between`). */
export const BETWEEN_WORDS = { ja: '二つのモデルの間（範囲の中）', en: 'Between the two models (inside the range)' };
