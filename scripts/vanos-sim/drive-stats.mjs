/**
 * What a recorded drive looks like, in the few numbers that decide whether a test can be driven:
 * how long a sample takes, whether the opening is ever held, what the opening does while the foot is
 * steady, how fast the engine speed rises in each gear. The same function reads the simulated drive
 * and the real one, so the simulated driver can be checked against the road before anything is
 * tested with it (the owner's rule, 2026-12-22: a simulated drive that holds RO is not a drive).
 *
 * `JULY_2026` is this function's answer on the owner's four July 2026 drives (4,497 samples), as
 * numbers only: the drives themselves hold the car's identity and are not in this repository. With
 * VANOS_DRIVE_LOGS=<folder of those .json logs> the workflow check reads them again and compares.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { REGION_DEFAULTS } from '../../src/lib/vanos/drivenRegion.ts';

const q = (a, p) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

function gearOf(s) {
    const g = REGION_DEFAULTS.gearing;
    if (!(s.speed > 8) || !(s.rpm > 900)) return 0;
    const k = s.speed / (s.rpm / 1000);
    let best = 0, bd = Infinity;
    for (let i = 0; i < g.ratios.length; i++) { const d = Math.abs(k - g.kmhPerKrpmAtRatio1 / g.ratios[i]) / (g.kmhPerKrpmAtRatio1 / g.ratios[i]); if (d < bd) { bd = d; best = i + 1; } }
    return bd < g.tolerance ? best : 0;
}

/** @param runs  arrays of { t (s), rpm, ro, pedal, speed (km/h) }, one per recorded run */
export function driveStats(runs) {
    const periods = [], steadyRate = {}, stretches = [], part = {};
    let longestStayS = 0, n = 0, under2 = 0;
    for (const run of runs) {
        let cur = null;
        for (let i = 0; i < run.length; i++) {
            const b = run[i];
            n++; if (b.ro < 2) under2++;
            // The longest time the engine stayed within ±150 rpm and ±2 RO of where it was, opening 5 or more.
            if (b.ro >= 5) {
                let j = i;
                while (j + 1 < run.length && run[j + 1].t - run[j].t < 1.5 && Math.abs(run[j + 1].rpm - b.rpm) <= 150 && Math.abs(run[j + 1].ro - b.ro) <= 2) j++;
                longestStayS = Math.max(longestStayS, run[j].t - b.t);
            }
            if (!i) continue;
            const a = run[i - 1], dt = b.t - a.t;
            if (dt <= 0 || dt > 1.5) { cur = null; continue; }
            periods.push(dt);
            const g = gearOf(b);
            const steady = Math.abs(b.pedal - a.pedal) <= 3 && b.ro >= 5 && b.ro < 85 && g > 0 && g === gearOf(a);
            if (!steady) { cur = null; continue; }
            (steadyRate[g] ??= []).push((b.rpm - a.rpm) / dt);
            if (!cur) { cur = { n: 0, t0: a.t, rpm0: a.rpm, ro0: a.ro, pedal: [] }; stretches.push(cur); }
            cur.n++; cur.t1 = b.t; cur.rpm1 = b.rpm; cur.ro1 = b.ro; cur.pedal.push(b.pedal);
            // Part pedal, the foot still (1.5 pedal points or less from the last sample): what the
            // opening and the car's own two cam targets do from one sample to the next.
            if (Math.abs(b.pedal - a.pedal) <= 1.5 && b.pedal >= 20 && b.pedal < 100 && a.ro >= 5) {
                const k = (part[g] ??= { ro: [], intake: [], exhaust: [] });
                k.ro.push(Math.abs(b.ro - a.ro));
                if (Number.isFinite(b.intakeTarget) && Number.isFinite(a.intakeTarget)) k.intake.push(Math.abs(b.intakeTarget - a.intakeTarget));
                if (Number.isFinite(b.exhaustTarget) && Number.isFinite(a.exhaustTarget)) k.exhaust.push(Math.abs(b.exhaustTarget - a.exhaustTarget));
            }
        }
    }
    const long = stretches.filter(s => s.n >= 5);
    const rising = long.filter(s => s.rpm1 - s.rpm0 >= 200);
    const sd = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))); };
    const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
    return {
        samples: n,
        periodS: r2(q(periods, 0.5)),
        /** Share of all samples with the opening under 2 (the car is rolling or cruising). */
        shareRoUnder2: r2(under2 / Math.max(1, n)),
        longestStayS: r2(longestStayS),
        /** Stretches of five samples or more with a steady foot in one gear, opening 5 to 85. */
        steadyStretches: long.length,
        steadySecondsP50: r2(q(long.map(s => s.t1 - s.t0), 0.5)),
        footSdP50: r2(q(long.map(s => sd(s.pedal)), 0.5)),
        /**
         * Part pedal with the foot still, by gear: pairs of samples; how far the opening moved from
         * one to the next (median, and the share that moved more than 5); and the share of pairs in
         * which the car's own cam target moved 2 degrees or less — what an app sending 2 degrees a
         * sample can keep up with.
         */
        stillFoot: Object.fromEntries(Object.entries(part).filter(([, k]) => k.ro.length >= 10).map(([g, k]) => [g, {
            pairs: k.ro.length, roStepP50: r2(q(k.ro, 0.5)), roStepOver5: r2(k.ro.filter(x => x > 5).length / k.ro.length),
            intakeWithin2: k.intake.length ? r2(k.intake.filter(x => x <= 2).length / k.intake.length) : null,
            exhaustWithin2: k.exhaust.length ? r2(k.exhaust.filter(x => x <= 2).length / k.exhaust.length) : null,
        }])),
        /** Of the stretches where the engine speed rose 200 rpm or more: the share where RO rose too, and by how much per 1,000 rpm. */
        roRisesShare: rising.length ? r2(rising.filter(s => s.ro1 > s.ro0).length / rising.length) : null,
        roPer1000RpmP50: r2(q(rising.map(s => (s.ro1 - s.ro0) / (s.rpm1 - s.rpm0) * 1000), 0.5)),
        /** rpm per second with a steady foot, by gear (median). */
        rpmPerS: Object.fromEntries(Object.entries(steadyRate).filter(([, v]) => v.length >= 10).map(([g, v]) => [g, Math.round(q(v, 0.5))])),
    };
}

/** `driveStats` on the owner's four July 2026 drives, computed 2026-12-22. Numbers only. */
export const JULY_2026 = {
    samples: 4497, periodS: 0.43, shareRoUnder2: 0.86, longestStayS: 1.31, steadyStretches: 18, steadySecondsP50: 3, footSdP50: 1.12,
    stillFoot: {
        2: { pairs: 47, roStepP50: 0.8, roStepOver5: 0.15, intakeWithin2: 0.72, exhaustWithin2: 0.68 },
        3: { pairs: 21, roStepP50: 1.33, roStepOver5: 0.29, intakeWithin2: 0.62, exhaustWithin2: 0.81 },
    },
    roRisesShare: 0.89, roPer1000RpmP50: 16.46, rpmPerS: { 1: 903, 2: 455, 3: 291, 4: 139 },
};

/** The simulated record's samples (LiveMeasurement) in the shape `driveStats` reads. */
export const fromRecord = (run) => run.map(s => ({ t: s.time, rpm: s.rpm, ro: s.rawLoad, pedal: s.pwg1, speed: s.vehicleSpeed, intakeTarget: s.evanSoll, exhaustTarget: s.avanSoll }));

/** The real logs of a folder (OpenWAM's telemetry .json), or null when the folder is not there. */
export function readLogs(dir) {
    try {
        return readdirSync(dir).filter(f => /^2026.*\.json$/.test(f)).map(f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).samples.map(s => ({ t: s.t, rpm: s.rpm, ro: s.ro, pedal: s.pedal, speed: s.speed, intakeTarget: s.evanSoll, exhaustTarget: s.avanSoll })));
    } catch { return null; }
}
