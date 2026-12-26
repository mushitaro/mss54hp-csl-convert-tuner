/**
 * The drive after a VANOS write, at the points its plan named (D12, decided by the owner 2026-12-21).
 *
 * The cam test measures the air at a VANOS breakpoint. Between breakpoints the DME interpolates the
 * cam target, and kf_rf_soll gives the fuel of a straight line between its own breakpoints: both
 * assume the air follows the cam evenly, which the car need not do. The workflow simulation
 * (verify:vanos-workflow 7.4) found λ 3–5 % off at 3,500 rpm, between 3,100 and 4,000. So the plan
 * names the points half-way to each neighbouring breakpoint (`ChangePlan.checkAt`), the write keeps
 * them with "one before" (`TablesSnapshot.checkAt`), and the next session reads the λ integrator at
 * each one from its runs. This only says where to drive and what λ read there.
 */

import { tierRun, type VanosRunInput } from './baseline';
import type { CheckPoint } from './change';

/** A check point with what the runs held there. `lambda` is the mean of the two banks' integrators. */
export interface CheckReading extends CheckPoint {
    /** Samples inside the window (usable by the VE mode's filter, with both integrators). */
    n: number;
    lambda: number | null;
}

/**
 * How near a sample must be: ±75 rpm, and ±5 % of the opening (at least 1 point). Narrow, so a point
 * half-way to a breakpoint does not count the samples held on the measured cell next to it.
 */
export const CHECK_WINDOW = { rpm: 75, roShare: 0.05, roMin: 1 };

/** Enough samples to say what the integrator reads (about 2 s at 2.35 Hz). */
export const CHECK_MIN_SAMPLES = 5;

/** `reasons` is the tiered sample's (baseline.ts): a sample whose cam was not on the car's own map
 *  target ('camNotArrived') is left out. Since the part-load test follows a copy of the map over a
 *  whole range (design 0.13), the test's own samples pass through these points with a cam moved;
 *  what λ read there says nothing about the table the car holds. */
export interface CheckSample {
    rpm: number;
    /** The opening as logged (AQ_REL): a check point is a place between points of a VANOS map,
     *  on the map's RO (opening.ts). */
    rawRo: number;
    usable: boolean; lambda?: number; reasons?: readonly string[];
}

export function readCheckPoints(points: readonly CheckPoint[], samples: readonly CheckSample[]): CheckReading[] {
    return points.map(p => {
        const dRo = Math.max(CHECK_WINDOW.roMin, p.ro * CHECK_WINDOW.roShare);
        const near = samples.filter(s => s.usable && s.lambda !== undefined && !s.reasons?.includes('camNotArrived')
            && Math.abs(s.rpm - p.rpm) <= CHECK_WINDOW.rpm && Math.abs(s.rawRo - p.ro) <= dRo);
        const lambda = near.length >= CHECK_MIN_SAMPLES ? near.reduce((a, s) => a + s.lambda!, 0) / near.length : null;
        return { ...p, n: near.length, lambda: lambda === null ? null : Math.round(lambda * 1000) / 1000 };
    });
}

/** The samples of the runs not left out on BASELINE, as BASELINE tiers them. */
export function checkSamples(runs: readonly VanosRunInput[], excluded: Record<number, string>): CheckSample[] {
    return runs.filter(r => excluded[r.run] === undefined).flatMap(r => tierRun(r.raw, r.usable, r.loadOf));
}

/** The points with what λ read there in this session as `before`, for the write to keep. */
export function withBefore(points: readonly CheckPoint[], samples: readonly CheckSample[]): CheckPoint[] {
    return readCheckPoints(points, samples).map(r => {
        const p: CheckPoint = { rpm: r.rpm, ro: r.ro, share: r.share };
        return r.lambda === null ? p : { ...p, before: r.lambda };
    });
}

/** One line, the screen's and the assistant's: where, how much of the cam change, what λ read. */
export function checkLine(r: CheckReading, ja: boolean): string {
    const at = `${Math.round(r.rpm).toLocaleString('en-US')} rpm・RO ${r.ro} %`;
    const share = ja ? `カムがセルの変化の ${Math.round(r.share * 100)} % だけ動く所` : `the cam moves ${Math.round(r.share * 100)} % of the cell's change`;
    const was = r.before === undefined ? null : r.before;
    const read = r.lambda !== null
        ? (was !== null
            ? (ja ? `λ 積分器 書く前 ${was.toFixed(3)} → 書いたあと ${r.lambda.toFixed(3)}（差 ${diffPct(r.lambda, was)} %、${r.n} サンプル）`
                : `λ integrator ${was.toFixed(3)} before the write → ${r.lambda.toFixed(3)} after (${diffPct(r.lambda, was)} %, ${r.n} samples)`)
            : (ja ? `λ 積分器 ${r.lambda.toFixed(3)}（${r.n} サンプル。書く前はここを走っていない）` : `λ integrator ${r.lambda.toFixed(3)} (${r.n} samples; not driven before the write)`))
        : (ja ? `まだ走っていない（${r.n} / ${CHECK_MIN_SAMPLES} サンプル）` : `not driven yet (${r.n} / ${CHECK_MIN_SAMPLES} samples)`);
    return ja ? `${at}（${share}）：${read}` : `${at} (${share}): ${read}`;
}

/** After − before, in percent of before, signed, one decimal. */
function diffPct(after: number, before: number): string {
    const d = Math.round(((after - before) / before) * 1000) / 10;
    return `${d > 0 ? '+' : ''}${d.toFixed(1)}`;
}
