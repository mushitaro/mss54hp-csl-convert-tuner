/**
 * What step 1 measured at each held step: the air ratio the CHANGE step multiplies kf_rf_soll by
 * (Motion design §3.6, "手順 1 の結果があるセルはその比").
 *
 * The DME on this car fuels from the ALPHA-N table, not from a live air meter, so moving the cams
 * does not move its air figure (rf/ml) at all. What moves is the λ integrator: the table still says
 * the old air, the cylinders take the new air, the mixture goes lean or rich and the integrator
 * corrects it. So the ratio of the integrator held at the step to the integrator on the map's own
 * angles, at the same rpm and opening, IS the change in air the table has to learn.
 *
 *     ratio = mean(stft at the step, after it settled) / mean(stft on the map, same rpm and RO)
 *
 * Both banks are averaged. Held and map-side samples are both taken AT the step's operating point —
 * the test cell the plan names (CamStep.at), else where the step was mostly held: rpm ± 150 and
 * RO ± 2 %, or, at full load, RO 85 % or more on a pull — once the integrator has settled there. A
 * step with too few of either, or one where the rpm wandered while it was held, gets no ratio rather
 * than a wrong one.
 */

export interface StepSample {
    atMs: number;
    rpm: number;
    /** RO %, the opening both maps are indexed by. */
    ro: number;
    /** Mean of the two banks' λ integrators (1.000 = no correction). */
    stft: number;
    /** Nothing was commanded: the cams were on the map. */
    free: boolean;
}

export interface StepWindow {
    n: number;
    intake: number | null;
    exhaust: number | null;
    /** When the step was confirmed arrived, and when it was left (the next send or the stop). */
    arrivedAtMs: number;
    leftAtMs: number | null;
    /** The operating point the plan measures the step at (CamStep.at), when it says. */
    at?: { rpm: number; ro: number } | null;
}

export interface StepRatio {
    n: number;
    intake: number | null;
    exhaust: number | null;
    rpm: number | null;
    ro: number | null;
    /** Samples at the step after settling, and map-side samples at the same point. */
    heldN: number;
    baseN: number;
    ratio: number | null;
    /** Why there is no ratio, in the screen's words. Null when there is one. */
    missing: string | null;
}

export const STEP_RESULT_DEFAULTS = {
    /** The integrator needs a moment after the cam arrives, and after the engine reaches the point.
     *  At full load the point is crossed on a pull, so the moment counts from the throttle opening —
     *  and the pull has to stay in the rpm band after it (see `atPoint`). */
    settleMs: 1500,
    minSamples: 5,
    rpmBand: 150,
    roBand: 2,
    /** A held step whose rpm spread is wider than this did not hold one operating point. */
    maxRpmSpread: 300,
    /** At or above this RO the point is "full load", crossed on pulls (checks.ts fullLoadRo). */
    fullLoadRo: 85,
    /** A gap longer than this between samples ends a stretch at the point. */
    gapMs: 1000,
};

type Opts = typeof STEP_RESULT_DEFAULTS;
type Point = { rpm: number; ro: number };

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };

/**
 * The samples of `list` (one cam state, in time order) that stand for `point`: at its load (within
 * the RO band, or at full load for a full-load point), within the rpm band, and settled — at least
 * `settle` since the stretch at that load began, and since `from`. Before 2026-12-21 a step took
 * every sample from its arrival to its end, so the lift to RO ≤ moveMaxRo the cams are moved at,
 * and the way back up to the cell, were averaged into the step: the ratios came out about a fifth
 * short and the change was planned on the wrong RO row (workflow simulation, verify:vanos-workflow
 * 5.1, 5.2 and 6.7). A pull, which crosses the point in under a second, had no ratio at all (5.3).
 */
function atPoint(list: StepSample[], point: Point, from: number, o: Opts): StepSample[] {
    const full = point.ro >= o.fullLoadRo;
    const inRpm = (x: StepSample) => Math.abs(x.rpm - point.rpm) <= o.rpmBand;
    // The stretch the integrator settles over: at the point (part load), or at full load (a pull,
    // whose rpm sweeps by nature — the settling counts from the throttle opening).
    const there = (x: StepSample) => (full ? x.ro >= o.fullLoadRo : Math.abs(x.ro - point.ro) <= o.roBand && inRpm(x));
    const out: StepSample[] = [];
    let start: number | null = null;
    let prev: number | null = null;
    for (const x of list) {
        if (!there(x) || (prev !== null && x.atMs - prev > o.gapMs)) start = null;
        prev = x.atMs;
        if (!there(x)) continue;
        if (start === null) start = x.atMs;
        if (x.atMs - Math.max(start, from) >= o.settleMs && inRpm(x)) out.push(x);
    }
    return out;
}

export function stepRatios(samples: StepSample[], steps: StepWindow[], nowMs: number, opts: Partial<Opts> = {}): StepRatio[] {
    const o: Opts = { ...STEP_RESULT_DEFAULTS, ...opts };
    const free = samples.filter(s => s.free);
    return steps.map(st => {
        const end = st.leftAtMs ?? nowMs;
        const inWindow = samples.filter(s => !s.free && s.atMs >= st.arrivedAtMs && s.atMs <= end);
        const out: StepRatio = { n: st.n, intake: st.intake, exhaust: st.exhaust, rpm: null, ro: null, heldN: 0, baseN: 0, ratio: null, missing: null };
        // The point: the plan's, or (a plan made by hand) where the step was mostly held.
        let point: Point | null = st.at ?? null;
        if (!point) {
            const late = inWindow.filter(s => s.atMs >= st.arrivedAtMs + o.settleMs);
            if (late.length) point = { rpm: median(late.map(s => s.rpm)), ro: median(late.map(s => s.ro)) };
        }
        const held = point ? atPoint(inWindow, point, st.arrivedAtMs, o) : [];
        out.heldN = held.length;
        if (held.length < o.minSamples) {
            const full = !!point && point.ro >= o.fullLoadRo;
            out.missing = full
                ? `引っ張りでは、λ 積分器が落ち着く前に ${Math.round(point!.rpm)} rpm を過ぎる（落ち着いたサンプル ${held.length} 個、${o.minSamples} 個要る）`
                : point && inWindow.length >= o.minSamples
                    ? `段で ${Math.round(point.rpm)} rpm、RO ${point.ro.toFixed(0)} に落ち着いたサンプルが ${held.length} 個（${o.minSamples} 個要る。回転数か開度が動いた）`
                    : `段で落ち着いたサンプルが ${held.length} 個（${o.minSamples} 個要る）`;
            return out;
        }
        const rpms = held.map(s => s.rpm);
        out.rpm = mean(rpms);
        out.ro = mean(held.map(s => s.ro));
        if (Math.max(...rpms) - Math.min(...rpms) > o.maxRpmSpread) { out.missing = '段の間に回転数が動いた（一つの点で測れていない）'; return out; }
        const base = atPoint(free, point!, -Infinity, o);
        out.baseN = base.length;
        if (base.length < o.minSamples) { out.missing = `同じ回転数と開度で、マップの角度のサンプルが ${base.length} 個（${o.minSamples} 個要る）`; return out; }
        out.ratio = mean(held.map(s => s.stft)) / mean(base.map(s => s.stft));
        return out;
    });
}
