/**
 * VANOS step 0 — the drives, counted in three tiers (Motion design §3.4, §10.3; review answer 04).
 *
 * A sample is counted three times, each tier inside the one before:
 *
 *   1. **passed**     — the engine was in this cell. Every sample of a run that has a cell.
 *   2. **VE-usable**  — TUNER's own verdict: the sample survived `processLogData`, the filter the
 *                       VE correction reads. Not re-decided here; the caller hands it in.
 *   3. **model-usable** — VE-usable, AND the things a model comparison also needs are on the record
 *                       and in range: the rf_korr gate was shut (no enrichment on top of the map),
 *                       both cams were where the DME wanted them, and the exhaust temperature, the
 *                       tank-vent valve and the lambda-freeze flag were recorded.
 *
 * Oil temperature is a condition in the design and is NOT checked: no TUNER record carries it
 * (no block or RAM read in `logProfile.ts` provides one). `MODEL_GATE_UNCHECKED` says so, and the
 * panel shows it, rather than the tier quietly meaning less than it says.
 *
 * The lambda-freeze flag is required to be RECORDED, never read: `LogDataPoint.lambdaFreeze` says
 * nothing may gate on its value until a car has shown what it means.
 *
 * ## Runs, and leaving one out
 *
 * A run can be left out with a reason (the driver's words, or why it stopped) and put back. Nothing
 * is deleted: every count is rebuilt from the runs each time, so putting a run back gives exactly
 * the counts there were before it was left out. `verify:vanos-baseline` holds that.
 */

import { timeScaleSeconds } from '@/lib/log-engine/filter';
import type { LogDataPoint } from '@/lib/types';
import {
    drivenRegion, mergeRegions, nearestIndex,
    type CellVisit, type DrivenRegion, type MapAxes, type RegionOptions, type RegionSample,
} from './drivenRegion';

/** Why a VE-usable sample is still not model-usable. One sample can have several. */
export type ModelReason =
    | 'rfKorrOpen'          // the DME was enriching on top of the map
    | 'rfKorrUnknown'       // no gate verdict for this sample (no tables, no air data, no speed)
    | 'camMissing'          // a cam's actual or target angle was not in the sample
    | 'camNotArrived'       // a cam was further than the tolerance from its target
    | 'egtMissing'
    | 'tankVentMissing'     // no tank-vent reading recent enough
    | 'tankVentOpen'        // the valve was purging (TETV > 0)
    | 'lambdaFreezeMissing';

export const MODEL_REASONS: readonly ModelReason[] = [
    'rfKorrOpen', 'rfKorrUnknown', 'camMissing', 'camNotArrived',
    'egtMissing', 'tankVentMissing', 'tankVentOpen', 'lambdaFreezeMissing',
];

/** Conditions of the design that no TUNER record can check yet. */
export const MODEL_GATE_UNCHECKED = ['oilTemp'] as const;

export interface ModelGate {
    /** |actual − target| per bank, °KW. The sweep's own arrival tolerance. */
    camTolDeg: number;
    /**
     * How old a slow-lane reading may be and still stand for this sample, seconds. Tank vent and the
     * freeze flag arrive in block 19, one sample in eight, so "recorded" means "read within this".
     */
    slowChannelMaxAgeS: number;
}

export const MODEL_GATE_DEFAULTS: ModelGate = { camTolDeg: 2, slowChannelMaxAgeS: 5 };

/** One sample, with the three verdicts. `ro` is the opening the VE map is binned on (the table's
 *  RO); `rawRo` the opening as logged, which the VANOS maps are read with (opening.ts). */
export interface TieredSample extends RegionSample {
    /** VE-usable and every model condition met. */
    model: boolean;
    /** Empty when `model`; `['notVeUsable']` is not used — a sample TUNER dropped has TUNER's reason. */
    reasons: ModelReason[];
    /** The lambda feedback (mean of the two banks' integrators), when the sample carries both. */
    lambda?: number;
    /** The road speed the sample carries, km/h; absent when it has none (`speed` is then 0, which
     *  must not be read as "the car stood"). */
    roadSpeed?: number;
    /** The exhaust temperature the DME read, °C, when the sample carries it. */
    egt?: number;
}

/**
 * The run's samples, tiered.
 *
 * `raw` is the run as recorded. `usable` is what TUNER kept of it — `processLogData(raw).data`, or
 * that annotated by `VECalculator.annotateRfKorr` so it carries `rfKorrGateOpen`. Matched to `raw`
 * by timestamp: the filter copies samples, so identity does not survive it, and a run's timestamps
 * are unique.
 *
 * `loadOf` is the opening the VE map is binned on. The filter divides the raw opening by the
 * session's interpolation factor (`correctedLoad`); for a raw sample the caller supplies the same.
 */
export function tierRun(
    raw: readonly LogDataPoint[],
    usable: readonly LogDataPoint[],
    loadOf: (p: LogDataPoint) => number,
    gate: Partial<ModelGate> = {},
): TieredSample[] {
    const g: ModelGate = { ...MODEL_GATE_DEFAULTS, ...gate };
    const secondsPerUnit = timeScaleSeconds(raw as LogDataPoint[]);
    const kept = new Map<number, LogDataPoint>();
    for (const p of usable) kept.set(p.time, p);

    const ordered = raw.slice().sort((a, b) => a.time - b.time);
    let tankVentAt: number | null = null;
    let tankVent: number | null = null;
    let freezeAt: number | null = null;

    return ordered.map(p => {
        const t = p.time * secondsPerUnit;
        if (p.tankVent !== undefined) { tankVentAt = t; tankVent = p.tankVent; }
        if (p.lambdaFreeze !== undefined) freezeAt = t;
        const fresh = (at: number | null) => at !== null && t - at <= g.slowChannelMaxAgeS;

        const lambda = p.stft1 !== undefined && p.stft2 !== undefined ? (p.stft1 + p.stft2) / 2 : undefined;
        const roadSpeed = typeof p.vehicleSpeed === 'number' && Number.isFinite(p.vehicleSpeed) ? p.vehicleSpeed : undefined;
        const base: RegionSample & { roadSpeed?: number } = { t, rpm: p.rpm, ro: loadOf(p), rawRo: p.rawLoad, speed: p.vehicleSpeed ?? 0, usable: kept.has(p.time), ...(roadSpeed !== undefined ? { roadSpeed } : {}) };
        const egt = typeof p.exhaustTemp === 'number' && Number.isFinite(p.exhaustTemp) ? p.exhaustTemp : undefined;
        if (!base.usable) return { ...base, model: false, reasons: [], lambda, egt };

        const k = kept.get(p.time)!;
        const reasons: ModelReason[] = [];
        if (k.rfKorrGateOpen === undefined) reasons.push('rfKorrUnknown');
        else if (k.rfKorrGateOpen) reasons.push('rfKorrOpen');
        const cams = [p.evan1Ist, p.evanSoll, p.avan1Ist, p.avanSoll];
        if (cams.some(x => x === undefined || !Number.isFinite(x))) reasons.push('camMissing');
        else if (Math.abs(p.evan1Ist! - p.evanSoll!) > g.camTolDeg || Math.abs(p.avan1Ist! - p.avanSoll!) > g.camTolDeg) {
            reasons.push('camNotArrived');
        }
        if (p.exhaustTemp === undefined) reasons.push('egtMissing');
        if (!fresh(tankVentAt)) reasons.push('tankVentMissing');
        else if ((tankVent ?? 0) > 0) reasons.push('tankVentOpen');
        if (!fresh(freezeAt)) reasons.push('lambdaFreezeMissing');
        return { ...base, model: reasons.length === 0, reasons, lambda, egt };
    });
}

/** A run of the session, tiered, and whether it is left out. */
/** One stored run: as recorded, and what TUNER's filter kept of it (annotated with the rf_korr gate). */
export interface VanosRunInput {
    run: number;
    raw: LogDataPoint[];
    usable: LogDataPoint[];
    /** Raw opening → the opening the VE map is binned on, as the session's filter divides it. */
    loadOf: (p: LogDataPoint) => number;
}

export interface BaselineRun {
    run: number;
    samples: TieredSample[];
    /** Left out, with the reason as said. Undefined = in. */
    excluded?: string;
}

export interface BaselineCell extends CellVisit {
    /** Model-usable samples in this cell. `samples` ⊇ `usable` ⊇ `model`. */
    model: number;
    /** Mean lambda feedback over the cell's VE-usable samples, or null with none. */
    lambdaMean: number | null;
}

export interface Baseline {
    region: DrivenRegion | null;
    cells: BaselineCell[];
    /** Totals over the runs that are in. */
    passed: number;
    veUsable: number;
    model: number;
    /** VE-usable samples by why they are not model-usable (a sample with two reasons counts twice). */
    reasons: Record<ModelReason, number>;
    /** Median seconds between samples over the runs that are in, or null with fewer than two. */
    samplePeriodS: number | null;
    included: number[];
    excluded: { run: number; reason: string }[];
    /** Every sample of the runs that are in, in order: where the car was, and whether TUNER kept it.
     *  For a point of the simulation that is not on kf_rf_soll's breakpoints (checks.ts). */
    points: BaselinePoint[];
    /** The highest exhaust temperature in the runs that are in — the driving before any angle is
     *  changed — and how many samples carried one. What the fixed stop limit is read against
     *  (`egtNotice`). */
    exhaustTemp: { maxC: number | null; samples: number };
}

/**
 * How close ordinary driving already comes to the temperature a test stops at.
 *
 * The limit is fixed in the app (camCommand `STOP_LIMITS.egtMaxC`); nobody sets it before a test
 * (owner, 2026-12-23: 「なぜ排気温度の上限をきめるのですか？」). Its number has no written basis yet, so
 * what the car reads with nothing changed is put next to it: a drive that already comes within
 * `EGT_NEAR_C` of the limit will be stopped often once an angle adds air, and that is said before a
 * test rather than found out during it. A notice, not a refusal.
 */
export const EGT_NEAR_C = 50;
export function egtNotice(seen: Baseline['exhaustTemp'], limitC: number): { maxC: number | null; limitC: number; near: boolean; words: string } {
    const { maxC, samples } = seen;
    if (maxC === null) {
        return { maxC, limitC, near: false, words: `これまでの走行データに、排気温度がありません。測定中は ${limitC} ℃ を超えると中止します。` };
    }
    const max = Math.round(maxC);
    const near = maxC >= limitC - EGT_NEAR_C;
    const words = maxC > limitC
        ? `カム角を変える前の走行で、排気温度が最高 ${max} ℃ でした（${samples} サンプル）。測定を中止する温度の ${limitC} ℃ を、すでに超えています。このままでは、測定を始めてもすぐに中止します。`
        : near
            ? `カム角を変える前の走行で、排気温度は最高 ${max} ℃ でした（${samples} サンプル）。測定を中止する温度の ${limitC} ℃ まで ${Math.round(limitC - maxC)} ℃ です。空気量が増えると、測定中に中止が続くかもしれません。`
            : `カム角を変える前の走行で、排気温度は最高 ${max} ℃ でした（${samples} サンプル）。測定中は ${limitC} ℃ を超えると中止します。`;
    return { maxC, limitC, near, words };
}

export interface BaselinePoint {
    /** `ro`: the table's RO (kf_rf_soll's rows, a simulation file's). `rawRo`: the map's RO (the
     *  VANOS maps' rows), as logged. See opening.ts. */
    run: number; t: number; rpm: number; ro: number; rawRo: number; usable: boolean;
    /** Road speed, km/h; null or absent when the sample has none. */
    speed?: number | null;
}

const zeroReasons = (): Record<ModelReason, number> =>
    Object.fromEntries(MODEL_REASONS.map(r => [r, 0])) as Record<ModelReason, number>;

function median(xs: number[]): number | null {
    if (!xs.length) return null;
    const s = xs.slice().sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
}

/**
 * The step-0 picture of the runs that are in. Each run's region is computed on its own and then
 * merged (`mergeRegions`), so the gap between two runs never joins them into one stay or one pull.
 */
export function buildBaseline(runs: readonly BaselineRun[], axes: MapAxes, options: Partial<RegionOptions> = {}): Baseline {
    const inRuns = runs.filter(r => r.excluded === undefined);
    const region = mergeRegions(inRuns.map(r => drivenRegion(r.samples, axes, options)));
    const model = new Map<string, number>();
    const lambda = new Map<string, { sum: number; n: number }>();
    const reasons = zeroReasons();
    const gaps: number[] = [];
    let passed = 0, veUsable = 0, modelN = 0;
    const points: BaselinePoint[] = [];
    let egtMax: number | null = null, egtN = 0;
    for (const r of inRuns) {
        for (let i = 0; i < r.samples.length; i++) {
            const s = r.samples[i];
            if (Number.isFinite(s.rpm) && Number.isFinite(s.ro) && Number.isFinite(s.rawRo)) points.push({ run: r.run, t: s.t, rpm: s.rpm, ro: s.ro, rawRo: s.rawRo, usable: s.usable, speed: s.roadSpeed ?? null });
            if (i > 0) { const d = s.t - r.samples[i - 1].t; if (d > 0) gaps.push(d); }
            if (s.egt !== undefined) { egtN++; if (egtMax === null || s.egt > egtMax) egtMax = s.egt; }
            const row = nearestIndex(axes.ro, s.ro);
            const col = nearestIndex(axes.rpm, s.rpm);
            if (row < 0 || col < 0) continue;
            passed++;
            if (!s.usable) continue;
            veUsable++;
            const key = `${row}:${col}`;
            if (s.lambda !== undefined) {
                const l = lambda.get(key) ?? { sum: 0, n: 0 };
                l.sum += s.lambda; l.n++;
                lambda.set(key, l);
            }
            for (const x of s.reasons) reasons[x]++;
            if (s.model) { modelN++; model.set(key, (model.get(key) ?? 0) + 1); }
        }
    }
    const cells: BaselineCell[] = (region?.cells ?? []).map(c => {
        const key = `${c.row}:${c.col}`;
        const l = lambda.get(key);
        return { ...c, model: model.get(key) ?? 0, lambdaMean: l ? l.sum / l.n : null };
    });
    return {
        region,
        cells,
        passed,
        veUsable,
        model: modelN,
        reasons,
        samplePeriodS: median(gaps),
        included: inRuns.map(r => r.run),
        excluded: runs.filter(r => r.excluded !== undefined).map(r => ({ run: r.run, reason: r.excluded! })),
        points,
        exhaustTemp: { maxC: egtMax, samples: egtN },
    };
}

/** Leave a run out (with the reason as said) or put it back (`reason` null). Never removes a run. */
export function setExcluded(runs: readonly BaselineRun[], run: number, reason: string | null): BaselineRun[] {
    return runs.map(r => {
        if (r.run !== run) return r;
        if (reason === null) { const { excluded: _gone, ...rest } = r; void _gone; return rest; }
        return { ...r, excluded: reason };
    });
}
