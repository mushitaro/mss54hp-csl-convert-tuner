/**
 * How much the air changed at full load, read from pulls on the road (Motion design §12 D13).
 *
 * At full throttle with the PATCH on, the λ loop stays closed and the integrator keeps working,
 * so it does carry the answer. What it cannot do is jump to it. The sensor is narrowband: it says
 * only "lean" or "rich", a moment late. The DME answers with a fixed motion (the 0401 binary's
 * `KF_LA_KI_POS` / `KI_NEG` / `KP_POS` / `KP_NEG`, and the July 2026 drives at RO 2 % or more):
 *
 *     lean seen  →  the integrator climbs  0.0498 a second   (the binary: 0.05)
 *     rich seen  →  it falls               0.0405 a second   (the binary: 0.0406)
 *     the sensor switches → one jump, +0.020 at lean, −0.0098 at rich
 *
 * So every pair of neighbouring samples says one of three things about the correction the table
 * needs at that rpm (the real air ÷ the table's air — "the truth"):
 *
 *     it climbed at the full rate  →  the sensor said lean all along: the truth is ABOVE the value
 *     it fell at the full rate     →  rich all along: the truth is BELOW the value
 *     anything else                →  the sensor switched inside: the truth was CROSSED there
 *
 * A mean of the samples is wrong while the integrator is still on its way (that is what read 1–3
 * points low before 2026-12-21). The bounds are never wrong. Around one rpm, all pulls of one cam
 * state give lower bounds, upper bounds and crossings; the truth is whatever fits between them.
 * The air change is the cam state's truth ÷ the map's truth, as a range:
 *
 *     both sides bounded, narrow  →  a value (the middle) and its range
 *     one side only               →  "at least" or "at most"
 *     neither                     →  nothing
 *
 * It needs the map-side integrator to turn near the rpm. If the full-load table is far off, the
 * integrator runs one way through the whole pull (every full-throttle pull of July 2026 fell from
 * 3,500 rpm to the end: the table was richer than the loop could take back) and there is no
 * crossing to compare against. The full-load VE has to be matched first.
 *
 * Checked on a sandbox car with the DME's loop, sensor delays 0.1–0.45 s, 4th and 5th gear, a
 * narrow and a broad change of 0 and 10 %, a flat and a rich table: of 576 readings the stated
 * range held the truth in 572; the middle of a value was within 1.4 points.
 */

export interface PullSample {
    atMs: number;
    rpm: number;
    ro: number;
    /** The λ integrators, one per bank (1.000 = no correction). */
    banks: number[];
}

export const PULL_RANGE_DEFAULTS = {
    /** The integrator's two speeds at load, per second (July 2026 drives, RO ≥ 2 %; the 0401 binary says 0.05 and 0.0406). */
    upPerS: 0.0498,
    downPerS: 0.0405,
    /** A pair of samples moved "at the full rate" within this share of it. */
    rampTol: 0.2,
    /** Where the truth is, when the sensor switched between two samples: no lower than the smaller
     *  of the two minus `turnBelow`, no higher than the larger plus `turnAbove` (the jump up is
     *  twice the jump down, so the integrator swings mostly above the truth). */
    turnBelow: 0.018,
    turnAbove: 0.006,
    /** How late the sensor sees the mixture. Not measured at full load on this car (the July pulls
     *  never turned), so every bound must hold for each of these. */
    delaysMs: [100, 250, 450],
    /** No bound counts before this long at full load (the throttle opening upsets the mixture). */
    settleMs: 500,
    /** Bounds within this of the rpm count. */
    rpmBand: 120,
    /** The truth is taken to change by no more than this per rpm (3.5 % over 100 rpm)… */
    slopePerRpm: 3.5e-4,
    /** …and to bend by no more than this at 100 rpm from the point (a bound that far is this loose). */
    curve: 0.008,
    /** A value is never stated tighter than ± this (the sandbox's middles were off by up to 1.4 points). */
    floor: 0.015,
    /** A range wider than this is not a value. */
    maxWidth: 0.05,
    fullLoadRo: 85,
    gapMs: 1000,
};
export type PullRangeOpts = typeof PULL_RANGE_DEFAULTS;

interface Bound { rpm: number; lo: number; hi: number }
export interface Side { lo: number | null; hi: number | null; n: number }

/** The stretches of `list` at full load, in time order. */
function stretches(list: PullSample[], o: PullRangeOpts): PullSample[][] {
    const out: PullSample[][] = [];
    let cur: PullSample[] = [];
    for (const x of list) {
        const on = x.ro >= o.fullLoadRo;
        if (!on || (cur.length && x.atMs - cur[cur.length - 1].atMs > o.gapMs)) { if (cur.length > 1) out.push(cur); cur = []; }
        if (on) cur.push(x);
    }
    if (cur.length > 1) out.push(cur);
    return out;
}

/** What each pair of samples of one bank says about the truth, at the rpm the sensor was answering for. */
function bounds(list: PullSample[], bank: number, delayMs: number, o: PullRangeOpts): Bound[] {
    const out: Bound[] = [];
    for (const s of stretches(list, o)) {
        const f = (x: PullSample) => x.banks[Math.min(bank, x.banks.length - 1)];
        // The rpm and the integrator at a moment inside the stretch (null before it began).
        const at = (ms: number) => {
            for (let j = 0; j + 1 < s.length; j++) {
                if (ms < s[j].atMs || ms > s[j + 1].atMs) continue;
                const k = (ms - s[j].atMs) / (s[j + 1].atMs - s[j].atMs);
                return { rpm: s[j].rpm + k * (s[j + 1].rpm - s[j].rpm), f: f(s[j]) + k * (f(s[j + 1]) - f(s[j])) };
            }
            return null;
        };
        for (let i = 0; i + 1 < s.length; i++) {
            if (s[i].atMs - s[0].atMs < o.settleMs) continue;
            const dt = s[i + 1].atMs - s[i].atMs;
            const a = f(s[i]), b = f(s[i + 1]);
            const perS = (b - a) / (dt / 1000);
            const lean = perS >= o.upPerS * (1 - o.rampTol) && perS <= o.upPerS * (1 + o.rampTol);
            const rich = -perS >= o.downPerS * (1 - o.rampTol) && -perS <= o.downPerS * (1 + o.rampTol);
            if (lean || rich) {
                // The sensor said the same thing through the whole pair: about the mixture made one delay earlier.
                for (const k of [0.25, 0.75]) {
                    const p = at(s[i].atMs + k * dt - delayMs);
                    if (p) out.push({ rpm: p.rpm, lo: lean ? p.f : -Infinity, hi: rich ? p.f : Infinity });
                }
            } else {
                const p = at(s[i].atMs + 0.5 * dt - delayMs);
                if (p) out.push({ rpm: p.rpm, lo: Math.min(a, b) - o.turnBelow, hi: Math.max(a, b) + o.turnAbove });
            }
        }
    }
    return out;
}

/** The truth at `rpm` that fits every bound near it: all straight lines through the band, no steeper than `slopePerRpm`. */
function bracket(all: Bound[], rpm: number, o: PullRangeOpts): Side {
    const near = all.filter(p => Math.abs(p.rpm - rpm) <= o.rpmBand);
    if (!near.length) return { lo: null, hi: null, n: 0 };
    const fit = (tol: number) => {
        let lo = Infinity, hi = -Infinity;
        for (let k = -14; k <= 14; k++) {
            const slope = (k / 14) * o.slopePerRpm;
            let l = -Infinity, u = Infinity;
            for (const p of near) {
                const x = p.rpm - rpm, loose = o.curve * (x / 100) ** 2;
                l = Math.max(l, p.lo - slope * x - loose);
                u = Math.min(u, p.hi - slope * x + loose);
            }
            if (l <= u + 2 * tol) { lo = Math.min(lo, l - tol); hi = Math.max(hi, u + tol); }
        }
        return lo === Infinity && hi === -Infinity ? null : { lo, hi };
    };
    // Bounds that contradict each other (noise, a jump inside a "full rate" pair) are loosened together until they fit.
    for (let tol = 0; tol <= 0.03; tol += 0.002) {
        const r = fit(tol);
        if (r) return { lo: Number.isFinite(r.lo) ? r.lo : null, hi: Number.isFinite(r.hi) ? r.hi : null, n: near.length };
    }
    return { lo: null, hi: null, n: near.length };
}

export interface PullRange {
    /** The air change as a ratio (1.05 = 5 % more): its lower and upper end. Null = not bounded on that side. */
    lo: number | null;
    hi: number | null;
    /** The middle, when both ends are known and no further apart than `maxWidth`. */
    value: number | null;
    /** The truth on the map's own angles and at the cam state (bank 1, the middle delay): which side each one lacks. */
    base: Side;
    held: Side;
}

export function pullRange(base: PullSample[], held: PullSample[], rpm: number, opts: Partial<PullRangeOpts> = {}): PullRange {
    const o: PullRangeOpts = { ...PULL_RANGE_DEFAULTS, ...opts };
    const nBanks = Math.max(1, Math.min(...[...base, ...held].map(x => x.banks.length)));
    const los: number[] = [], his: number[] = [];
    for (let bank = 0; bank < nBanks; bank++) {
        // One bank: the range has to hold whichever delay is the real one.
        let lo: number | null = Infinity, hi: number | null = -Infinity;
        for (const d of o.delaysMs) {
            const b = bracket(bounds(base, bank, d, o), rpm, o), c = bracket(bounds(held, bank, d, o), rpm, o);
            lo = lo === null || c.lo === null || b.hi === null ? null : Math.min(lo, c.lo / b.hi);
            hi = hi === null || c.hi === null || b.lo === null ? null : Math.max(hi, c.hi / b.lo);
        }
        if (lo !== null) los.push(lo);
        if (hi !== null) his.push(hi);
    }
    // Both banks got the same cams: each bank's bound holds for the engine.
    let lo = los.length ? Math.max(...los) : null, hi = his.length ? Math.min(...his) : null;
    if (lo !== null && hi !== null) {
        if (lo > hi) [lo, hi] = [hi, lo];
        if (hi - lo < 2 * o.floor) { const m = (lo + hi) / 2; lo = m - o.floor; hi = m + o.floor; }
    }
    const mid = o.delaysMs[Math.floor(o.delaysMs.length / 2)];
    return {
        lo, hi,
        value: lo !== null && hi !== null && hi - lo <= o.maxWidth ? (lo + hi) / 2 : null,
        base: bracket(bounds(base, 0, mid, o), rpm, o),
        held: bracket(bounds(held, 0, mid, o), rpm, o),
    };
}
