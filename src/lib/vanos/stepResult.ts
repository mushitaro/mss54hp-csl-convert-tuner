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
 *
 * Settled means the integrator has turned. It does not jump to the answer: it ramps, about 4 % a
 * second (the July 2026 drives: 0.0375 /s up, 0.031 /s down, medians), because the narrowband
 * sensor says only rich or lean. While it ramps one way the mixture is still off and the value is
 * not the answer yet; once it turns, it swings around the answer, and the samples from that turn on
 * average to it. A fixed settling time was wrong both ways: too long for a small change, too short
 * for a 10 % one (a quarter of the change was still missing after 1.5 s).
 *
 * Full load on the road is a pull: the rpm sweeps through the point and the integrator is still on
 * its way there, so a mean of its samples reads 1–3 points low (verify:vanos-workflow 5.3b before
 * 2026-12-21). A pull is read another way (pullRange.ts, D13): each pair of samples says whether
 * the truth is above the integrator, below it, or was crossed, and the air change is the range that
 * fits all of them — a value with its range, "at least", "at most", or nothing. The owner measures
 * on the road only (no chassis dynamometer). A full-load step held at one rpm still gives a ratio
 * like a part-load one.
 */

import { pullRange, PULL_RANGE_DEFAULTS, type PullSample } from './pullRange';

export interface StepSample {
    atMs: number;
    rpm: number;
    /** RO %, the opening both maps are indexed by. */
    ro: number;
    /** Mean of the two banks' λ integrators (1.000 = no correction). */
    stft: number;
    /** Each bank's integrator, for a pull (pullRange.ts reads the banks one by one). */
    banks?: number[];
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
    /** The car's three tables when the step was measured (change.ts tablesFingerprint): a ratio is
     *  against the map and kf_rf_soll of that table, and means nothing against another one. */
    table?: string | null;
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
    /** StepWindow.table. */
    table?: string | null;
    /** A full-load pull (the rpm swept): the range the air change lies in, in % (null = that side is
     *  not bounded), and its direction when the range does not include zero. `ratio` is its middle
     *  when both sides are bounded and the range is narrow enough to be a value. */
    pull?: { loPct: number | null; hiPct: number | null; direction: PullDirection };
}

/** Which way the air went on a pull: more, less, or not told (the range includes zero). */
export type PullDirection = 'more' | 'less' | null;
export const PULL_WORDS: Record<'more' | 'less' | 'unknown', { ja: string; en: string }> = {
    more: { ja: '空気が増えた', en: 'more air' },
    less: { ja: '空気が減った', en: 'less air' },
    unknown: { ja: '増えたか減ったか分からない', en: 'too small to tell' },
};

export const STEP_RESULT_DEFAULTS = {
    /** The least time after the cam arrives, and after the engine reaches the point, before a turn
     *  of the integrator counts (the sensor sees the mixture 0.3 s late). At full load the point is
     *  crossed on a pull, so it counts from the throttle opening (see `atPoint`). */
    settleMs: 500,
    /** The integrator has turned once it has come back this far from its furthest value (the
     *  readout moves ~0.016 a sample at 2.35 Hz; less than this is a wobble, not a turn). */
    turn: 0.008,
    /** How fast the integrator ramps, per second, for the screen's words. */
    integratorPerS: 0.035,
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
 * the RO band, or at full load for a full-load point), within the rpm band, and settled — from the
 * integrator's first turn after the stretch at that load began (and `settleMs` after it, and after
 * `from`). Before 2026-12-21 a step took every sample from its arrival to its end, so the lift to
 * RO ≤ moveMaxRo the cams are moved at, and the way back up to the cell, were averaged into the step:
 * the ratios came out about a fifth short and the change was planned on the wrong RO row (workflow
 * simulation, verify:vanos-workflow 5.1, 5.2 and 6.7).
 *
 * `stretches` gets, for each stretch at the load, when it began, when it first reached the rpm band
 * and whether the integrator had turned by the time it left — what the screen says when a pull gives
 * no ratio.
 */
interface Stretch { startMs: number; bandMs: number | null; turnedInBand: boolean; n: number }
function atPoint(list: StepSample[], point: Point, from: number, o: Opts, stretches?: Stretch[]): StepSample[] {
    const full = point.ro >= o.fullLoadRo;
    const inRpm = (x: StepSample) => Math.abs(x.rpm - point.rpm) <= o.rpmBand;
    // The stretch the integrator settles over: at the point (part load), or at full load (a pull,
    // whose rpm sweeps by nature — the settling counts from the throttle opening).
    const there = (x: StepSample) => (full ? x.ro >= o.fullLoadRo : Math.abs(x.ro - point.ro) <= o.roBand && inRpm(x));
    const out: StepSample[] = [];
    type Cur = Stretch & { seen: StepSample[]; turned: boolean };
    let cur: Cur | null = null;
    let prev: number | null = null;
    const close = () => { if (cur && stretches) stretches.push({ startMs: cur.startMs, bandMs: cur.bandMs, turnedInBand: cur.turnedInBand, n: cur.n }); cur = null; };
    const take = (c: Cur, xs: StepSample[]) => { for (const x of xs) if (inRpm(x)) { out.push(x); c.turnedInBand = true; } };
    for (const x of list) {
        if (!there(x) || (prev !== null && x.atMs - prev > o.gapMs)) close();
        prev = x.atMs;
        if (!there(x)) continue;
        if (!cur) cur = { startMs: x.atMs, bandMs: null, turnedInBand: false, n: 0, seen: [], turned: false };
        cur.n++;
        if (cur.bandMs === null && inRpm(x)) cur.bandMs = x.atMs;
        if (x.atMs - Math.max(cur.startMs, from) < o.settleMs) continue;
        if (cur.turned) { take(cur, [x]); continue; }
        // Follow the ramp until it turns: a come-back of `turn` from its furthest value (counted from
        // that value), or no movement at all over four samples (a ramp moves ~0.06 in that time:
        // the integrator is already at the answer, counted from the first of them).
        const seen = cur.seen; seen.push(x);
        const v = seen.map(y => y.stft);
        const hi = Math.max(...v), lo = Math.min(...v);
        let from_: number | null = null;
        if (hi - lo >= o.turn) {
            const iHi = v.indexOf(hi), iLo = v.indexOf(lo);
            const up = iHi > iLo;   // the ramp's way so far: towards its furthest value
            const far = up ? iHi : iLo;
            if (Math.abs(v[v.length - 1] - v[far]) >= o.turn) from_ = far;
        }
        const tail = v.slice(-4);
        if (from_ === null && tail.length === 4 && Math.max(...tail) - Math.min(...tail) < o.turn) from_ = v.length - 4;
        if (from_ !== null) { cur.turned = true; take(cur, seen.slice(from_)); }
    }
    close();
    return out;
}

/** The step's full-load samples swept the rpm (a pull on the road), rather than holding it. */
function isPull(inWindow: StepSample[], o: Opts): boolean {
    const rpms = inWindow.filter(x => x.ro >= o.fullLoadRo).map(x => x.rpm);
    return rpms.length > 0 && Math.max(...rpms) - Math.min(...rpms) > o.maxRpmSpread;
}

const pct1 = (ratio: number) => Math.round((ratio - 1) * 1000) / 10;
const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`;

/** A full-load step driven as pulls: the range of the air change at the point (pullRange.ts). */
function pullResult(out: StepRatio, point: Point, free: StepSample[], inWindow: StepSample[], o: Opts): StepRatio {
    const toPull = (list: StepSample[]): PullSample[] => list.map(s => ({ atMs: s.atMs, rpm: s.rpm, ro: s.ro, banks: s.banks ?? [s.stft] }));
    const r = pullRange(toPull(free), toPull(inWindow), point.rpm, { fullLoadRo: o.fullLoadRo, gapMs: o.gapMs });
    const near = inWindow.filter(s => s.ro >= o.fullLoadRo && Math.abs(s.rpm - point.rpm) <= o.rpmBand);
    out.rpm = point.rpm;
    out.ro = near.length ? mean(near.map(s => s.ro)) : point.ro;
    out.heldN = r.held.n;
    out.baseN = r.base.n;
    const loPct = r.lo === null ? null : pct1(r.lo), hiPct = r.hi === null ? null : pct1(r.hi);
    out.pull = { loPct, hiPct, direction: loPct !== null && loPct > 0 ? 'more' : hiPct !== null && hiPct < 0 ? 'less' : null };
    if (r.value !== null) { out.ratio = r.value; return out; }
    const rpm = Math.round(point.rpm).toLocaleString('en-US');
    const slower = 'もっと遅く上がるギアで、もっと低い回転数から全開にすると決まる';
    if (r.base.n === 0) out.missing = `マップの角度のままの全開の引っ張りが ${rpm} rpm を通っていない（先に、マップの角度で同じ引っ張りをする）`;
    else if (r.base.lo === null || r.base.hi === null) {
        const way = r.base.lo === null && r.base.hi !== null ? '下がり続けていた（全開のテーブルが濃い）' : r.base.hi === null && r.base.lo !== null ? '上がり続けていた（全開のテーブルが薄い）' : '折り返していない';
        out.missing = `マップの角度の引っ張りで、${rpm} rpm のあたりで λ の補正が${way}ので、比べる元が決まらない。先に全開の VE を合わせるか、${slower}`;
    }
    else if (r.held.n === 0) out.missing = `この段の全開の引っ張りが ${rpm} rpm を通っていない`;
    else if (loPct !== null && hiPct !== null) out.missing = `道の引っ張り：空気の変化は ${signed(loPct)} 〜 ${signed(hiPct)} % の間（幅が ${Math.round(PULL_RANGE_DEFAULTS.maxWidth * 100)} ポイントを超えるので、値にはしない）。同じ引っ張りを足すと狭くなる`;
    else if (loPct !== null) out.missing = `道の引っ張り：空気の変化は ${signed(loPct)} % 以上（上は分からない。λ の補正が ${rpm} rpm を過ぎても上がり続けていた）。${slower}`;
    else if (hiPct !== null) out.missing = `道の引っ張り：空気の変化は ${signed(hiPct)} % 以下（下は分からない。λ の補正が ${rpm} rpm を過ぎても下がり続けていた）。${slower}`;
    else out.missing = `この段の引っ張りでは、${rpm} rpm のあたりで λ の補正から空気の変化を読み取れなかった`;
    return out;
}

export function stepRatios(samples: StepSample[], steps: StepWindow[], nowMs: number, opts: Partial<Opts> = {}): StepRatio[] {
    const o: Opts = { ...STEP_RESULT_DEFAULTS, ...opts };
    const free = samples.filter(s => s.free);
    return steps.map(st => {
        const end = st.leftAtMs ?? nowMs;
        const inWindow = samples.filter(s => !s.free && s.atMs >= st.arrivedAtMs && s.atMs <= end);
        const out: StepRatio = { n: st.n, intake: st.intake, exhaust: st.exhaust, rpm: null, ro: null, heldN: 0, baseN: 0, ratio: null, missing: null, ...(st.table ? { table: st.table } : {}) };
        // The point: the plan's, or (a plan made by hand) where the step was mostly held.
        let point: Point | null = st.at ?? null;
        if (!point) {
            const late = inWindow.filter(s => s.atMs >= st.arrivedAtMs + o.settleMs);
            if (late.length) point = { rpm: median(late.map(s => s.rpm)), ro: median(late.map(s => s.ro)) };
        }
        const stretches: Stretch[] = [];
        const held = point ? atPoint(inWindow, point, st.arrivedAtMs, o, stretches) : [];
        if (point && point.ro >= o.fullLoadRo && isPull(inWindow, o)) return pullResult(out, point, free, inWindow, o);
        out.heldN = held.length;
        if (held.length < o.minSamples) {
            const full = !!point && point.ro >= o.fullLoadRo;
            const rpm = point ? Math.round(point.rpm).toLocaleString('en-US') : '';
            if (full) {
                out.missing = `全開で ${rpm} rpm に、λ 積分器が向きを変えてからのサンプルが ${held.length} 個（${o.minSamples} 個要る）。回転をもっと長く保つ`;
            } else {
                // One unbroken stretch at the point long enough for a turn means the hold was too
                // short for the integrator; none means the engine did not stay at the point.
                const longest = Math.max(0, ...stretches.map(x => x.n));
                out.missing = !point || inWindow.length < o.minSamples
                    ? `段で落ち着いたサンプルが ${held.length} 個（${o.minSamples} 個要る）`
                    : longest >= o.minSamples
                        ? `${rpm} rpm、RO ${point.ro.toFixed(0)} で、λ 積分器が向きを変えてからのサンプルが ${held.length} 個（${o.minSamples} 個要る）。積分器は 1 秒に約 ${Math.round(o.integratorPerS * 100)} % しか動かないので、段をもっと長く保つ`
                        : `段で ${rpm} rpm、RO ${point.ro.toFixed(0)} に続けていたサンプルが ${longest} 個（${o.minSamples} 個要る。回転数か開度が動いた）`;
            }
            return out;
        }
        const rpms = held.map(s => s.rpm);
        out.rpm = mean(rpms);
        out.ro = mean(held.map(s => s.ro));
        if (Math.max(...rpms) - Math.min(...rpms) > o.maxRpmSpread) { out.missing = '段の間に回転数が動いた（一つの点で測れていない）'; return out; }
        const base = atPoint(free, point!, -Infinity, o);
        out.baseN = base.length;
        if (base.length < o.minSamples) { out.missing = `同じ回転数と開度で、マップの角度のサンプルが ${base.length} 個（${o.minSamples} 個要る）`; return out; }
        const ratio = mean(held.map(s => s.stft)) / mean(base.map(s => s.stft));
        out.ratio = ratio;
        return out;
    });
}
