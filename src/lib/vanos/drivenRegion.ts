/**
 * VANOS step 0: where the drive went, and how the driver drives (Motion design §3.4 ① ②).
 *
 * Ported from OpenWAM `CSL_Simulator/frontend/lib/motion/drivenRegion.ts`, where it was written and
 * tested against the owner's four drives of 2026-07-17/18. The functions are the same; only this
 * header changed. Pure functions over a recorded log: no React, no link, no BIN. The map axes come
 * in as arguments.
 *
 * ## What this decides, and what it does not
 *
 * It does NOT decide which samples are usable. That is TUNER's verdict — the samples the VE filter
 * (`processLogData`) keeps — and `baseline.ts` hands it in per sample as `usable`. A second opinion
 * about it here would be a second answer to "which samples count".
 *
 * What it does decide is VANOS's own:
 *   - per cell of kf_rf_soll (rpm × RO): samples, passes, the longest continuous stay in seconds;
 *   - per gear: the rpm range driven, and every pull (rpm rising in one gear) with its rpm/s;
 *   - steady-opening holds: how long the driver held one opening;
 *   - the top speed.
 *
 * ## The cell
 *
 * A sample belongs to the cell of the NEAREST breakpoint on each axis — the cell the DME's own
 * interpolation leans on most. TUNER's VE correction splits a sample bilinearly over four cells
 * instead (cellCoverage.ts), so its weights and these counts are different questions: this one asks
 * "where was the engine", that one "how much evidence did each cell get".
 */

/** One sample of the log, as Motion needs it. `t` in seconds, speed in km/h. `ro` is the table's RO
 *  (aq_rel_rf, what kf_rf_soll is binned on); `rawRo` is the map's RO (AQ_REL, the log's `rawLoad`,
 *  what the DME reads the VANOS maps with). The two part below 2,400 rpm (opening.ts). */
export interface RegionSample {
    t: number;
    rpm: number;
    ro: number;
    rawRo: number;
    speed: number;
    /** TUNER's verdict for this sample (see the header). */
    usable: boolean;
}

/** kf_rf_soll's axes as the BIN holds them: rpm breakpoints (columns) and RO breakpoints (rows). */
export interface MapAxes {
    rpm: readonly number[];
    ro: readonly number[];
}

/**
 * How gears are told apart: km/h per 1,000 rpm at a gear ratio of 1, and the ratios.
 *
 * The default is the E46 M3 SMG II (4.23 / 2.53 / 1.67 / 1.23 / 1.00 / 0.83). 33.4 is read off the
 * owner's four drives of 2026-07-17/18: speed per 1,000 rpm clusters at 7.9, 13.2, 20.0 and 27.3,
 * and 20.0 × 1.67 = 33.4. A car with other tyres or a final drive passes its own.
 */
export interface Gearing {
    kmhPerKrpmAtRatio1: number;
    ratios: readonly number[];
    /** A sample is in a gear when its km/h per 1,000 rpm is within this fraction of the gear's. */
    tolerance: number;
}

export const E46_M3_SMG2: Gearing = {
    kmhPerKrpmAtRatio1: 33.4,
    ratios: [4.23, 2.53, 1.67, 1.23, 1.0, 0.83],
    // 8 %: speed and rpm come from different DS2 exchanges of one sample, about 0.3 s apart, so in a
    // 3rd-gear pull at 500 rpm/s a sample reads 6 % off its own gear. Neighbouring gears are 20 % or
    // more apart, so 8 % still cannot take a sample into the wrong one. That holds only for a speed
    // read WITH the sample: a speed carried over from an earlier read is not judged (`staleSpeed`).
    tolerance: 0.08,
};

export interface RegionOptions {
    gearing: Gearing;
    /** Two samples further apart than this are not continuous (a dropped read, a paused log). */
    maxGapS: number;
    /** Below this speed the gear is not judged (clutch, rolling off). */
    minSpeedKmh: number;
    /** A pull: rpm rising in one gear for at least this many rpm. */
    minPullRpm: number;
    /** A hold: opening within this many points of RO (TUNER's tpsStableThreshold is 5). */
    holdRoBand: number;
    /** A hold shorter than this is not listed. */
    minHoldS: number;
    /** A pull is full load when its mean RO is at or above this. */
    fullLoadRo: number;
    /** A pull goes on through a sample whose rpm is this much under the one before (readout jitter
     *  and a bump in the road; one such sample used to cut a pull in two). */
    pullDipRpm: number;
    /** The full-load part of a pull is listed from this many samples and this much rise: two
     *  samples give a rate nothing can be planned on. */
    minFullLoadSamples: number;
    minFullLoadRpm: number;
}

export const REGION_DEFAULTS: RegionOptions = {
    gearing: E46_M3_SMG2,
    maxGapS: 1.5,
    minSpeedKmh: 10,
    minPullRpm: 300,
    holdRoBand: 5,
    minHoldS: 3,
    fullLoadRo: 85,
    pullDipRpm: 30,
    minFullLoadSamples: 3,
    minFullLoadRpm: 150,
};

export interface CellVisit {
    /** Row (RO breakpoint index) and column (rpm breakpoint index) of kf_rf_soll. */
    row: number;
    col: number;
    samples: number;
    usable: number;
    /** How many separate times the drive came into this cell. */
    passes: number;
    /** The longest continuous stay, seconds (first to last sample of one pass). */
    longestStayS: number;
    /** All time in this cell, seconds (each sample counts its own interval, gaps excluded). */
    totalS: number;
}

export interface Stretch {
    startRpm: number;
    endRpm: number;
    seconds: number;
    /** Least-squares slope of rpm over time. */
    rpmPerS: number;
}

export interface Pull extends Stretch {
    gear: number;
    meanRo: number;
    /**
     * The longest run of samples inside the pull at full load (RO ≥ fullLoadRo), with its own rate:
     * a pull usually starts below full load (the tip-in), and that part's rate is not the rate the
     * full-load test has to live with (design §3.5, §8.3). Null when the full-load part is shorter
     * than `minFullLoadSamples` samples or `minFullLoadRpm`.
     */
    fullLoad: Stretch | null;
}

export interface Hold {
    meanRo: number;
    seconds: number;
    rpmMin: number;
    rpmMax: number;
    gear: number | null;
}

export interface GearUse {
    gear: number;
    samples: number;
    seconds: number;
    rpmMin: number;
    rpmMax: number;
}

export interface DrivenRegion {
    axes: MapAxes;
    cells: CellVisit[];
    gears: GearUse[];
    pulls: Pull[];
    holds: Hold[];
    topSpeedKmh: number;
    samples: number;
    usable: number;
    seconds: number;
}

/** Index of the nearest breakpoint; ties go to the lower one. -1 for NaN or an empty axis. */
export function nearestIndex(axis: readonly number[], x: number): number {
    if (!Number.isFinite(x) || axis.length === 0) return -1;
    let best = 0;
    for (let i = 1; i < axis.length; i++) {
        if (Math.abs(axis[i] - x) < Math.abs(axis[best] - x)) best = i;
    }
    return best;
}

/** The gear (1-based) a sample is in, or null when it matches none (clutch, slip, standing). */
export function gearOf(rpm: number, speed: number, o: Pick<RegionOptions, 'gearing' | 'minSpeedKmh'>): number | null {
    if (!(rpm > 0) || !(speed >= o.minSpeedKmh)) return null;
    const perKrpm = (speed / rpm) * 1000;
    const { kmhPerKrpmAtRatio1: k, ratios, tolerance } = o.gearing;
    let best: number | null = null;
    let bestErr = Infinity;
    ratios.forEach((ratio, i) => {
        const err = Math.abs(perKrpm / (k / ratio) - 1);
        if (err <= tolerance && err < bestErr) { best = i + 1; bestErr = err; }
    });
    return best;
}

/** Least-squares slope of y over x; 0 for fewer than two distinct x. */
export function slope(xs: readonly number[], ys: readonly number[]): number {
    const n = xs.length;
    if (n < 2) return 0;
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
    return den > 0 ? num / den : 0;
}

function stretch(seg: readonly RegionSample[]): Stretch {
    return {
        startRpm: seg[0].rpm,
        endRpm: seg[seg.length - 1].rpm,
        seconds: seg[seg.length - 1].t - seg[0].t,
        rpmPerS: slope(seg.map(x => x.t), seg.map(x => x.rpm)),
    };
}

/** The interval a sample stands for: to the next sample, or none across a gap or at the end. */
function intervals(s: readonly RegionSample[], maxGapS: number): number[] {
    return s.map((x, i) => {
        if (i + 1 >= s.length) return 0;
        const dt = s[i + 1].t - x.t;
        return dt > 0 && dt <= maxGapS ? dt : 0;
    });
}

/** Whether sample i continues from sample i-1 (no gap). Two samples with the same time stamp (a
 *  log written to whole tenths of a second) are continuous; they used to end a stay and a pull. */
const continues = (s: readonly RegionSample[], i: number, maxGapS: number) =>
    i > 0 && s[i].t - s[i - 1].t >= 0 && s[i].t - s[i - 1].t <= maxGapS;

/**
 * Which samples carry a road speed that was not read with them.
 *
 * A log profile that reads the speed once in many samples writes the last value into the samples
 * between (the VE profile: once in 32, eleven seconds). A gear judged from such a speed is wrong as
 * soon as the rpm has moved: a 3rd-gear pull read as 2nd, then as no gear at all, and the pull cut
 * to pieces (independent review, 2026-12-21, reproduced on the July 2026 drives' timing). The VANOS
 * profile reads the speed with every sample; this is for every other log. A sample is stale when
 * its speed is the same number as in the samples before it while the rpm has moved further than
 * the gear tolerance since that number first appeared. On a steady cruise the rpm has not moved,
 * so nothing is lost there.
 */
export function staleSpeed(s: readonly RegionSample[], tolerance: number): boolean[] {
    const out: boolean[] = [];
    let first = 0;
    for (let i = 0; i < s.length; i++) {
        if (i === 0 || s[i].speed !== s[i - 1].speed) first = i;
        const r0 = s[first].rpm;
        out.push(r0 > 0 && Math.abs(s[i].rpm / r0 - 1) > tolerance);
    }
    return out;
}

export function drivenRegion(samples: readonly RegionSample[], axes: MapAxes, options: Partial<RegionOptions> = {}): DrivenRegion {
    const o: RegionOptions = { ...REGION_DEFAULTS, ...options };
    const s = samples.filter(x => Number.isFinite(x.t)).slice().sort((a, b) => a.t - b.t);
    const dt = intervals(s, o.maxGapS);
    const stale = staleSpeed(s, o.gearing.tolerance);
    const gear = s.map((x, i) => (stale[i] ? null : gearOf(x.rpm, x.speed, o)));

    // ── cells ──
    const cells = new Map<string, CellVisit>();
    let prevKey: string | null = null;
    let passStart = 0;
    for (let i = 0; i < s.length; i++) {
        const row = nearestIndex(axes.ro, s[i].ro);
        const col = nearestIndex(axes.rpm, s[i].rpm);
        if (row < 0 || col < 0) { prevKey = null; continue; }
        const key = `${row}:${col}`;
        let c = cells.get(key);
        if (!c) { c = { row, col, samples: 0, usable: 0, passes: 0, longestStayS: 0, totalS: 0 }; cells.set(key, c); }
        c.samples++;
        if (s[i].usable) c.usable++;
        c.totalS += dt[i];
        const sameStay = key === prevKey && continues(s, i, o.maxGapS);
        if (!sameStay) { c.passes++; passStart = s[i].t; }
        c.longestStayS = Math.max(c.longestStayS, s[i].t - passStart);
        prevKey = key;
    }

    // ── gears ──
    const gears = new Map<number, GearUse>();
    for (let i = 0; i < s.length; i++) {
        const g = gear[i];
        if (g === null) continue;
        let u = gears.get(g);
        if (!u) { u = { gear: g, samples: 0, seconds: 0, rpmMin: Infinity, rpmMax: -Infinity }; gears.set(g, u); }
        u.samples++;
        u.seconds += dt[i];
        u.rpmMin = Math.min(u.rpmMin, s[i].rpm);
        u.rpmMax = Math.max(u.rpmMax, s[i].rpm);
    }

    // ── pulls: one gear, continuous, rpm not falling by more than `pullDipRpm` from one sample to the next ──
    const pulls: Pull[] = [];
    let a = 0;
    const closePull = (from: number, to: number) => {
        if (to - from < 1) return;
        const seg = s.slice(from, to + 1);
        const rise = seg[seg.length - 1].rpm - seg[0].rpm;
        if (rise < o.minPullRpm) return;
        let best: RegionSample[] = [];
        let cur: RegionSample[] = [];
        for (const x of seg) {
            if (x.ro >= o.fullLoadRo) cur.push(x); else cur = [];
            if (cur.length > best.length) best = cur.slice();
        }
        pulls.push({
            gear: gear[from]!,
            ...stretch(seg),
            meanRo: seg.reduce((acc, x) => acc + x.ro, 0) / seg.length,
            fullLoad: best.length >= o.minFullLoadSamples && best[best.length - 1].rpm - best[0].rpm >= o.minFullLoadRpm ? stretch(best) : null,
        });
    };
    for (let i = 1; i <= s.length; i++) {
        const ok = i < s.length && gear[i] !== null && gear[i] === gear[a] && continues(s, i, o.maxGapS) && s[i].rpm >= s[i - 1].rpm - o.pullDipRpm;
        if (!ok) {
            if (gear[a] !== null) closePull(a, i - 1);
            a = i;
        }
    }

    // ── holds: opening within the band of where the hold started ──
    const holds: Hold[] = [];
    let h = 0;
    const closeHold = (from: number, to: number) => {
        const seg = s.slice(from, to + 1);
        const seconds = seg[seg.length - 1].t - seg[0].t;
        if (seconds < o.minHoldS) return;
        const gs = new Set(gear.slice(from, to + 1));
        holds.push({
            meanRo: seg.reduce((acc, x) => acc + x.ro, 0) / seg.length,
            seconds,
            rpmMin: Math.min(...seg.map(x => x.rpm)),
            rpmMax: Math.max(...seg.map(x => x.rpm)),
            gear: gs.size === 1 ? [...gs][0] : null,
        });
    };
    for (let i = 1; i <= s.length; i++) {
        // A hold starts on a sample that is moving: starting it on one that is not (pulling away
        // from a stop) used to drop the whole hold that followed.
        if (h < s.length && s[h].speed < o.minSpeedKmh) { h = i; continue; }
        const ok = i < s.length && continues(s, i, o.maxGapS) && Math.abs(s[i].ro - s[h].ro) <= o.holdRoBand && s[i].speed >= o.minSpeedKmh;
        if (!ok) {
            if (h < s.length && s[h].speed >= o.minSpeedKmh) closeHold(h, i - 1);
            h = i;
        }
    }

    return {
        axes,
        cells: [...cells.values()].sort((x, y) => x.row - y.row || x.col - y.col),
        gears: [...gears.values()].sort((x, y) => x.gear - y.gear),
        pulls,
        holds,
        topSpeedKmh: s.reduce((m, x) => Math.max(m, x.speed), 0),
        samples: s.length,
        usable: s.filter(x => x.usable).length,
        seconds: dt.reduce((acc, x) => acc + x, 0),
    };
}

/**
 * Several drives together (design §3.4: the region grows session by session). Cells and gears add;
 * pulls and holds are listed side by side. Each drive is computed on its own first, so a gap
 * between two drives never joins them into one stay or one pull.
 */
export function mergeRegions(regions: readonly DrivenRegion[]): DrivenRegion | null {
    if (regions.length === 0) return null;
    // A cell index means nothing across two BINs with different breakpoints: refuse, never re-bin.
    const axesKey = (r: DrivenRegion) => JSON.stringify([r.axes.rpm, r.axes.ro]);
    if (regions.some(r => axesKey(r) !== axesKey(regions[0]))) {
        throw new Error('mergeRegions: the drives were binned on different kf_rf_soll axes');
    }
    const cells = new Map<string, CellVisit>();
    const gears = new Map<number, GearUse>();
    for (const r of regions) {
        for (const c of r.cells) {
            const key = `${c.row}:${c.col}`;
            const m = cells.get(key);
            if (!m) { cells.set(key, { ...c }); continue; }
            m.samples += c.samples; m.usable += c.usable; m.passes += c.passes; m.totalS += c.totalS;
            m.longestStayS = Math.max(m.longestStayS, c.longestStayS);
        }
        for (const g of r.gears) {
            const m = gears.get(g.gear);
            if (!m) { gears.set(g.gear, { ...g }); continue; }
            m.samples += g.samples; m.seconds += g.seconds;
            m.rpmMin = Math.min(m.rpmMin, g.rpmMin); m.rpmMax = Math.max(m.rpmMax, g.rpmMax);
        }
    }
    return {
        axes: regions[0].axes,
        cells: [...cells.values()].sort((x, y) => x.row - y.row || x.col - y.col),
        gears: [...gears.values()].sort((x, y) => x.gear - y.gear),
        pulls: regions.flatMap(r => r.pulls),
        holds: regions.flatMap(r => r.holds),
        topSpeedKmh: Math.max(...regions.map(r => r.topSpeedKmh)),
        samples: regions.reduce((a, r) => a + r.samples, 0),
        usable: regions.reduce((a, r) => a + r.usable, 0),
        seconds: regions.reduce((a, r) => a + r.seconds, 0),
    };
}
