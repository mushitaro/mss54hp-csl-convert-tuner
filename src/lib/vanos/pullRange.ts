/**
 * How much the air changed at full load, read from pulls on the road (Motion design §12 D13).
 *
 * At full throttle with the PATCH on, the λ loop stays closed and the integrator keeps working,
 * so it does carry the answer. What it cannot do is jump to it. The sensor is narrowband: it says
 * only "lean" or "rich", a moment late. The DME answers with a fixed motion (the 0401 binary's
 * `KF_LA_KI_POS` / `KI_NEG` / `KP_POS` / `KP_NEG`, and the July 2026 drives at RO 2 % or more):
 *
 *     lean seen  →  the integrator climbs  about 0.050 a second
 *     rich seen  →  it falls               about 0.041 a second
 *     the sensor switches → one jump, +0.020 at lean, −0.0098 at rich
 *
 * So the samples say three kinds of thing about the correction the table needs at an rpm (the real
 * air ÷ the table's air — "the truth"):
 *
 *     a pair of samples climbed at the full rate  →  lean all along: the truth is ABOVE the value
 *     a pair fell at the full rate                →  rich all along: the truth is BELOW the value
 *     the integrator turned round at a sample     →  the sensor switched: the truth was CROSSED there
 *
 * A mean of the samples is wrong while the integrator is still on its way (that is what read 1–3
 * points low before 2026-12-21). Around one rpm, all pulls of one cam state give lower bounds,
 * upper bounds and crossings; the truth is whatever fits between them. The air change is the cam
 * state's truth ÷ the map's truth, as a range:
 *
 *     both sides bounded, narrow, enough pulls  →  a value (the middle) and its range
 *     one side only                             →  "at least" or "at most"
 *     neither                                   →  nothing
 *
 * ## What a bound needs (independent review, 2026-12-21)
 *
 * The first version called every pair that was not at the full rate "crossed". On the reviewer's
 * own loop model that turned "still on its way" into a narrow wrong value whenever a pair's rate
 * came out wrong for another reason, and two such reasons are real on the car:
 *
 *   - the time between two samples. A sample was stamped when it was delivered; one in eight
 *     carries the slow lane's reads after the trim, so the pairs next to it got a wrong rate. The
 *     samples now carry the time the trim itself was read (`LiveMeasurement.stftAtS`);
 *   - the rate itself. 0.050 / 0.041 are this car's July medians at load, not a law; the same
 *     drives gave 0.0375 / 0.031 over all loads. So the two rates are taken from the pulls being
 *     read (`sessionRates`: the middle of every run of three or more pairs going one way), and the
 *     constants are only what is used when the pulls show too few such pairs.
 *
 * And "crossed" now needs to be SEEN: the integrator went up and then down (or down and then up)
 * around a sample, each by more than the readout's noise. A pair with a rate nobody can explain
 * gives no bound at all. Bounds that contradict each other are no longer loosened until they fit
 * and then presented as a result: a little loosening (the noise) is allowed and widens the range;
 * more than that, and the two banks' ranges being apart, give no value. A value also needs two
 * pulls on the map's angles and two at the cam state, and a handful of bounds near the rpm from
 * each.
 *
 * It needs the map-side integrator to turn near the rpm. If the full-load table is far off, the
 * integrator runs one way through the whole pull (every full-throttle pull of July 2026 fell from
 * 3,500 rpm to the end: the table was richer than the loop could take back) and there is no
 * crossing to compare against. The full-load fuel table has to be matched first.
 *
 * Not confirmed on the car yet. Until it is, a value read this way is shown and compared with the
 * simulation, and is NOT taken into a write (useVanosChange `addFromStep`).
 */

export interface PullSample {
    atMs: number;
    rpm: number;
    ro: number;
    /** The λ integrators, one per bank (1.000 = no correction). */
    banks: number[];
}

export const PULL_RANGE_DEFAULTS = {
    /** The integrator's two speeds at load, per second, when the pulls themselves do not show them
     *  (July 2026 drives, RO ≥ 2 %; the 0401 binary says 0.05 and 0.0406). */
    upPerS: 0.0498,
    downPerS: 0.0405,
    /** A rate outside this is not the integrator's ramp, whatever the pulls seem to say. */
    rateMin: 0.02,
    rateMax: 0.09,
    /** One-way pairs needed, per direction, before the pulls' own rate replaces the constant. */
    rateMinPairs: 4,
    /** A pair of samples moved "at the full rate" within this share of it. */
    rampTol: 0.25,
    /** A turn is seen when the integrator moved this much one way into a sample and this much the
     *  other way out of it (the readout's noise is 0.0005 a sample). */
    minMove: 0.002,
    /** How far the truth may lie beyond the samples around a seen turn: on the side the integrator
     *  turned at (its real peak falls between two samples) and on the other side. */
    turnBeyond: 0.008,
    turnSlack: 0.004,
    /** The one jump at a switch (the binary's KP: +0.020 when lean is seen, −0.0098 when rich). */
    jumpUp: 0.020,
    jumpDown: 0.0098,
    /** How late the sensor sees the mixture. Not measured at full load on this car (the July pulls
     *  never turned), so every bound must hold for each of these. */
    delaysMs: [100, 300, 600],
    /** No bound counts before this long at full load (the throttle opening upsets the mixture). */
    settleMs: 500,
    /** Bounds within this of the rpm count. */
    rpmBand: 120,
    /** The truth is taken to change by no more than this per rpm (3.5 % over 100 rpm)… */
    slopePerRpm: 3.5e-4,
    /** …and to bend by no more than this at 100 rpm from the point (a bound that far is this loose). */
    curve: 0.008,
    /** Bounds that miss each other by no more than this are the readout's noise: the range is
     *  widened by it. By more, there is no result on that side. */
    maxLoosen: 0.004,
    /** A value is never stated tighter than ± this. */
    floor: 0.015,
    /** A range wider than this is not a value. */
    maxWidth: 0.05,
    /** Full-load pulls through the rpm needed on each side (the map's angles, the cam state)… */
    minPulls: 2,
    /** …and bounds near the rpm, per bank, on each side. */
    minBounds: 4,
    /** The two banks' ranges further apart than this: something is wrong, no value. */
    bankGap: 0.03,
    /** A pair of samples further apart than this is not read as "at the full rate". */
    maxPairMs: 550,
    closeTurns: true,
    fullLoadRo: 85,
    gapMs: 1000,
};
export type PullRangeOpts = typeof PULL_RANGE_DEFAULTS;

interface Bound { rpm: number; lo: number; hi: number; pull: number }
export interface Side {
    lo: number | null;
    hi: number | null;
    /** Bounds near the rpm, and the full-load pulls they came from. */
    n: number;
    pulls: number;
}

/** Why a range that has both ends is still not a value. */
export type NoValue = 'wide' | 'fewPulls' | 'fewBounds' | 'banksApart';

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

const bankOf = (x: PullSample, bank: number) => x.banks[Math.min(bank, x.banks.length - 1)];
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };

export interface Rates { upPerS: number; downPerS: number; /** Pairs each one was read from; 0 = the constant. */ upPairs: number; downPairs: number }

/**
 * The integrator's two speeds, from the pulls themselves: every run of three or more neighbouring
 * pairs that went the same way at a plausible speed is the sensor saying one thing throughout, and
 * the pairs inside it (not the first and the last, which may hold a switch) moved at the full rate.
 */
export function sessionRates(lists: PullSample[][], opts: Partial<PullRangeOpts> = {}): Rates {
    const o: PullRangeOpts = { ...PULL_RANGE_DEFAULTS, ...opts };
    const up: number[] = [], down: number[] = [];
    const nBanks = Math.max(1, Math.min(...lists.flat().map(x => x.banks.length), 2));
    for (const list of lists) {
        for (const s of stretches(list, o)) {
            for (let bank = 0; bank < nBanks; bank++) {
                let run: number[] = [];
                const close = () => {
                    if (run.length >= 3) (run[0] > 0 ? up : down).push(...run.slice(1, -1).map(Math.abs));
                    run = [];
                };
                for (let i = 0; i + 1 < s.length; i++) {
                    const dt = s[i + 1].atMs - s[i].atMs;
                    const r = dt > 0 ? (bankOf(s[i + 1], bank) - bankOf(s[i], bank)) / (dt / 1000) : 0;
                    const ok = s[i].atMs - s[0].atMs >= o.settleMs && Math.abs(r) >= o.rateMin && Math.abs(r) <= o.rateMax;
                    if (!ok || (run.length && Math.sign(r) !== Math.sign(run[0]))) close();
                    if (ok) run.push(r);
                }
                close();
            }
        }
    }
    return {
        upPerS: up.length >= o.rateMinPairs ? median(up) : o.upPerS,
        downPerS: down.length >= o.rateMinPairs ? median(down) : o.downPerS,
        upPairs: up.length >= o.rateMinPairs ? up.length : 0,
        downPairs: down.length >= o.rateMinPairs ? down.length : 0,
    };
}

/** What the samples of one bank say about the truth, at the rpm the sensor was answering for. */
function bounds(list: PullSample[], bank: number, delayMs: number, rates: Rates, o: PullRangeOpts, wide = false): Bound[] {
    const out: Bound[] = [];
    stretches(list, o).forEach((s, pull) => {
        const f = (x: PullSample) => bankOf(x, bank);
        // The rpm and the integrator at a moment inside the stretch (null outside it).
        const at = (ms: number) => {
            for (let j = 0; j + 1 < s.length; j++) {
                if (ms < s[j].atMs || ms > s[j + 1].atMs) continue;
                const span = s[j + 1].atMs - s[j].atMs;
                const k = span > 0 ? (ms - s[j].atMs) / span : 0;
                return { rpm: s[j].rpm + k * (s[j + 1].rpm - s[j].rpm), f: f(s[j]) + k * (f(s[j + 1]) - f(s[j])) };
            }
            return null;
        };
        const settled = (i: number) => s[i].atMs - s[0].atMs >= o.settleMs;
        // Each pair: at the full rate up (lean), at the full rate down (rich), or neither. A pair
        // next to a turn is neither, whatever its rate: with the jump of a switch inside it, a pair
        // that fell and then climbed can show the climbing rate (review, 2026-12-21). So is a pair
        // longer than `maxPairMs` — the one sample in eight that waits for the slow lane can hold a
        // whole swing.
        const delta: number[] = [];
        for (let i = 0; i + 1 < s.length; i++) delta.push(f(s[i + 1]) - f(s[i]));
        const sameWay = (i: number, j: number) => j < 0 || j >= delta.length || (delta[i] * delta[j] > 0 && Math.abs(delta[j]) >= o.minMove);
        const kind: ('lean' | 'rich' | null)[] = [];
        for (let i = 0; i + 1 < s.length; i++) {
            const dt = s[i + 1].atMs - s[i].atMs;
            const perS = dt > 0 ? delta[i] / (dt / 1000) : 0;
            const within = (rate: number) => rate >= 0 && Math.abs(perS) >= rate * (1 - o.rampTol) && Math.abs(perS) <= rate * (1 + o.rampTol);
            const plain = settled(i) && dt <= o.maxPairMs && sameWay(i, i - 1) && sameWay(i, i + 1);
            kind.push(!plain ? null : perS > 0 && within(rates.upPerS) ? 'lean' : perS < 0 && within(rates.downPerS) ? 'rich' : null);
        }
        for (let i = 0; i + 1 < s.length; i++) {
            if (!kind[i]) continue;
            const dt = s[i + 1].atMs - s[i].atMs;
            // The sensor said the same thing through the whole pair: about the mixture made one delay earlier.
            for (const k of [0.25, 0.75]) {
                const p = at(s[i].atMs + k * dt - delayMs);
                if (p) out.push({ rpm: p.rpm, lo: kind[i] === 'lean' ? p.f : -Infinity, hi: kind[i] === 'rich' ? p.f : Infinity, pull });
            }
        }
        // A turn seen at sample j: up into it and down out of it (the sensor went lean → rich), or
        // the other way. The switch lies in whichever of the two pairs is not at the full rate (in
        // either, when neither is), and the truth is the integrator one delay before the switch.
        for (let j = 1; j + 1 < s.length; j++) {
            if (!settled(j - 1)) continue;
            const d1 = f(s[j]) - f(s[j - 1]), d2 = f(s[j + 1]) - f(s[j]);
            if (d1 * d2 >= 0 || Math.min(Math.abs(d1), Math.abs(d2)) < o.minMove) continue;
            const peak = d1 > 0;   // the integrator turned at its top: its real peak is above the samples
            const three = [f(s[j - 1]), f(s[j]), f(s[j + 1])];
            if (wide) {
                // What holds however fast the loop swings between two samples. At a top (lean → rich)
                // the integrator stood, one delay before the switch, at the truth; since then it
                // climbed no more than the full rate for that delay (and the jump of a switch back,
                // when one fell inside it). The real top is no further above the samples than the
                // climb of one sample period. A bottom is the same the other way round.
                const dtS = Math.max(s[j].atMs - s[j - 1].atMs, s[j + 1].atMs - s[j].atMs) / 1000;
                const p = at(s[j].atMs - delayMs) ?? at(s[j].atMs);
                if (!p) continue;
                const d = delayMs / 1000;
                out.push(peak
                    ? { rpm: p.rpm, lo: Math.max(...three) - rates.upPerS * d - o.jumpUp - o.turnSlack, hi: Math.max(...three) + rates.upPerS * dtS + o.turnSlack, pull }
                    : { rpm: p.rpm, lo: Math.min(...three) - rates.downPerS * dtS - o.turnSlack, hi: Math.min(...three) + rates.downPerS * d + o.jumpDown + o.turnSlack, pull });
                continue;
            }
            const from = kind[j - 1] ? s[j].atMs : s[j - 1].atMs;
            const to = kind[j] ? s[j].atMs : s[j + 1].atMs;
            const a = at(from - delayMs), b = at(to - delayMs), mid = at((from + to) / 2 - delayMs);
            if (!a || !b || !mid) continue;
            const inside = s.filter(x => x.atMs >= from - delayMs && x.atMs <= to - delayMs).map(f);
            const lo = Math.min(a.f, b.f, ...inside), hi = Math.max(a.f, b.f, ...inside);
            out.push({ rpm: mid.rpm, lo: lo - (peak ? o.turnSlack : o.turnBeyond), hi: hi + (peak ? o.turnBeyond : o.turnSlack), pull });
        }
    });
    return out;
}

/** The truth at `rpm` that fits every bound near it: all straight lines through the band, no steeper than `slopePerRpm`. */
function bracketOf(all: Bound[], rpm: number, o: PullRangeOpts): Side & { fits: boolean } {
    const near = all.filter(p => Math.abs(p.rpm - rpm) <= o.rpmBand);
    const pulls = new Set(near.map(p => p.pull)).size;
    if (!near.length) return { lo: null, hi: null, n: 0, pulls: 0, fits: true };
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
    // Bounds that miss each other by the readout's noise are loosened together until they fit. By
    // more than that they contradict each other, and there is no result here.
    for (let tol = 0; tol <= o.maxLoosen + 1e-9; tol += 0.001) {
        const r = fit(tol);
        if (r) return { lo: Number.isFinite(r.lo) ? r.lo : null, hi: Number.isFinite(r.hi) ? r.hi : null, n: near.length, pulls, fits: true };
    }
    return { lo: null, hi: null, n: near.length, pulls, fits: false };
}

/**
 * One side (the map's angles, or the cam state) for one bank and one delay. The turns are read
 * closely first (the integrator one delay before the switch, between the samples around it). That
 * is right while the loop swings slower than the samples come; when it swings faster, such bounds
 * can miss each other, and then the turns are read the wide way, which holds regardless.
 */
function bracket(list: PullSample[], bank: number, delayMs: number, rates: Rates, rpm: number, o: PullRangeOpts): Side {
    const close = o.closeTurns ? bracketOf(bounds(list, bank, delayMs, rates, o), rpm, o) : null;
    const r = close?.fits ? close : bracketOf(bounds(list, bank, delayMs, rates, o, true), rpm, o);
    return { lo: r.lo, hi: r.hi, n: r.n, pulls: r.pulls };
}

export interface PullRange {
    /** The air change as a ratio (1.05 = 5 % more): its lower and upper end. Null = not bounded on that side. */
    lo: number | null;
    hi: number | null;
    /** The middle, when both ends are known, no further apart than `maxWidth`, and the evidence is enough. */
    value: number | null;
    /** Both ends are known and it is still not a value: why. Null otherwise. */
    noValue: NoValue | null;
    /** The truth on the map's own angles and at the cam state (bank 1, the middle delay): which side each one lacks. */
    base: Side;
    held: Side;
    /** The integrator's speeds the reading used, and whether the pulls themselves showed them. */
    rates: Rates;
}

export function pullRange(base: PullSample[], held: PullSample[], rpm: number, opts: Partial<PullRangeOpts> = {}): PullRange {
    const o: PullRangeOpts = { ...PULL_RANGE_DEFAULTS, ...opts };
    const rates = sessionRates([base, held], o);
    const all = [...base, ...held];
    const nBanks = all.length ? Math.max(1, Math.min(...all.map(x => x.banks.length))) : 1;
    const los: (number | null)[] = [], his: (number | null)[] = [];
    let fewBounds = false;
    for (let bank = 0; bank < nBanks; bank++) {
        // One bank: the range has to hold whichever delay is the real one.
        let lo: number | null = Infinity, hi: number | null = -Infinity;
        for (const d of o.delaysMs) {
            const b = bracket(base, bank, d, rates, rpm, o), c = bracket(held, bank, d, rates, rpm, o);
            if (b.n < o.minBounds || c.n < o.minBounds) fewBounds = true;
            lo = lo === null || c.lo === null || b.hi === null ? null : Math.min(lo, c.lo / b.hi);
            hi = hi === null || c.hi === null || b.lo === null ? null : Math.max(hi, c.hi / b.lo);
        }
        los.push(lo);
        his.push(hi);
    }
    // kf_rf_soll is one table for both banks, so the air change that matters is their mean: bounded
    // on a side only when every bank is.
    const meanOf = (a: (number | null)[]) => (a.length && a.every((v): v is number => v !== null) ? a.reduce((s, v) => s + v, 0) / a.length : null);
    let lo = meanOf(los), hi = meanOf(his);
    // Two banks whose own ranges are far apart, or a range that came out upside down: the reading
    // does not hold together, and saying a number would hide that.
    const apart = (() => {
        for (let i = 0; i < nBanks; i++) for (let j = 0; j < nBanks; j++) {
            const a = los[i], b = his[j];
            if (a !== null && b !== null && a - b > o.bankGap) return true;
        }
        return false;
    })();
    if (lo !== null && hi !== null && lo > hi) {
        if (lo - hi > 2 * o.floor) { lo = null; hi = null; } else [lo, hi] = [hi, lo];
    }
    const mid = o.delaysMs[Math.floor(o.delaysMs.length / 2)];
    const baseSide = bracket(base, 0, mid, rates, rpm, o);
    const heldSide = bracket(held, 0, mid, rates, rpm, o);
    let value: number | null = null;
    let noValue: NoValue | null = null;
    if (lo !== null && hi !== null) {
        if (apart) noValue = 'banksApart';
        else if (baseSide.pulls < o.minPulls || heldSide.pulls < o.minPulls) noValue = 'fewPulls';
        else if (fewBounds) noValue = 'fewBounds';
        else if (hi - lo > o.maxWidth) noValue = 'wide';
        else {
            if (hi - lo < 2 * o.floor) { const m = (lo + hi) / 2; lo = m - o.floor; hi = m + o.floor; }
            value = (lo + hi) / 2;
        }
    }
    return { lo, hi, value, noValue, base: baseSide, held: heldSide, rates };
}
