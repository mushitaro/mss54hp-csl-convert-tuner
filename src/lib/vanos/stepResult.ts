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
 * Both banks are averaged. The map-side samples are the ones taken with nothing commanded, inside
 * the same operating point (rpm ± 150, RO ± 2 %); a step with too few of either, or one where the
 * rpm wandered while it was held, gets no ratio rather than a wrong one.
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
    /** The integrator needs a moment after the cam arrives. */
    settleMs: 1500,
    minSamples: 5,
    rpmBand: 150,
    roBand: 2,
    /** A held step whose rpm spread is wider than this did not hold one operating point. */
    maxRpmSpread: 300,
};

const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;

export function stepRatios(samples: StepSample[], steps: StepWindow[], nowMs: number, opts = STEP_RESULT_DEFAULTS): StepRatio[] {
    return steps.map(st => {
        const end = st.leftAtMs ?? nowMs;
        const held = samples.filter(s => !s.free && s.atMs >= st.arrivedAtMs + opts.settleMs && s.atMs <= end);
        const out: StepRatio = { n: st.n, intake: st.intake, exhaust: st.exhaust, rpm: null, ro: null, heldN: held.length, baseN: 0, ratio: null, missing: null };
        if (held.length < opts.minSamples) { out.missing = `段で落ち着いたサンプルが ${held.length} 個（${opts.minSamples} 個要る）`; return out; }
        const rpms = held.map(s => s.rpm);
        out.rpm = mean(rpms);
        out.ro = mean(held.map(s => s.ro));
        if (Math.max(...rpms) - Math.min(...rpms) > opts.maxRpmSpread) { out.missing = '段の間に回転数が動いた（一つの点で測れていない）'; return out; }
        const base = samples.filter(s => s.free && Math.abs(s.rpm - out.rpm!) <= opts.rpmBand && Math.abs(s.ro - out.ro!) <= opts.roBand);
        out.baseN = base.length;
        if (base.length < opts.minSamples) { out.missing = `同じ回転数と開度で、マップの角度のサンプルが ${base.length} 個（${opts.minSamples} 個要る）`; return out; }
        const b = mean(base.map(s => s.stft));
        out.ratio = mean(held.map(s => s.stft)) / b;
        return out;
    });
}
